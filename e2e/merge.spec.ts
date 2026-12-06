import { expect, test, type Page } from '@playwright/test';
import { degrees, PDFDocument, rgb } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { buildOwnerLockedPdf } from '../tests/helpers/encryptedPdf';

const file = (name: string, bytes: Uint8Array | string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes),
});

async function fixture(name: string, width: number, rotation = 0) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, 400]);
  page.setRotation(degrees(rotation));
  page.drawText(name, { x: 30, y: 350, size: 18 });
  page.drawRectangle({ x: 30, y: 300, width: 90, height: 20, color: rgb(0, 0.4, 0.8) });
  return file(name, await doc.save());
}

const picker = (page: Page) => page.locator('#merge-file-input');
const action = (page: Page) => page.getByRole('button', { name: 'Unir PDF', exact: true });
const row = (page: Page, name: string) => page.getByRole('listitem').filter({
  has: page.getByText(name, { exact: true }),
});
const result = (page: Page) => page.getByRole('heading', { name: '2 páginas en un solo documento' });

test('identifies the broken file, then merges the remaining PDFs in the chosen order', async ({ page }, info) => {
  const a = await fixture('Primero.pdf', 310);
  const b = await fixture('Segundo.pdf', 320, 90);
  await page.goto('/es/merge');
  await picker(page).setInputFiles([a, file('dañado.pdf', 'invalid PDF'), b]);
  await action(page).click();
  const problem = row(page, 'dañado.pdf');
  await expect(problem.getByRole('alert')).toContainText('dañado, incompleto o no es un PDF válido');
  await expect(result(page)).toHaveCount(0);
  await problem.getByRole('button', { name: 'Quitar dañado.pdf' }).click();
  await expect(problem).toHaveCount(0);
  await row(page, b.name).getByRole('button', { name: 'Mover Segundo.pdf antes' }).click();
  await action(page).click();
  await expect(result(page)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar', exact: true }).click();
  const mergedPath = info.outputPath('merged.pdf');
  await (await download).saveAs(mergedPath);
  const pdf = await PDFDocument.load(await readFile(mergedPath));
  expect(pdf.getPages().map(p => [p.getWidth(), p.getRotation().angle])).toEqual([[320, 90], [310, 0]]);
  await page.getByRole('button', { name: 'Empezar otra unión' }).click();
  await expect(row(page, a.name)).toHaveCount(0);
  await expect(row(page, b.name)).toHaveCount(0);
});

test('explains edit restrictions and flags a zero-page PDF after removal', async ({ page }) => {
  const empty = await PDFDocument.create();
  await page.goto('/es/merge');
  await picker(page).setInputFiles([
    file('restringido.pdf', buildOwnerLockedPdf()),
    file('sin-paginas.pdf', await empty.save({ addDefaultPage: false })),
    await fixture('bueno.pdf', 300),
  ]);
  await action(page).click();
  await expect(row(page, 'restringido.pdf').getByRole('alert')).toContainText('restricciones de edición');
  await page.getByRole('button', { name: 'Quitar restringido.pdf' }).click();
  await action(page).click();
  await expect(row(page, 'sin-paginas.pdf').getByRole('alert')).toHaveText('El PDF no tiene páginas.');
  await expect(page.getByRole('button', { name: 'Descargar', exact: true })).toHaveCount(0);
});

test('shows the file size limit before processing', async ({ page }) => {
  await page.addInitScript(() => {
    const getSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!.get!;
    Object.defineProperty(File.prototype, 'size', {
      get(this: File) {
        return this.name === 'grande.pdf' ? 151 * 1024 * 1024 : getSize.call(this);
      },
    });
  });
  await page.goto('/es/merge');
  await picker(page).setInputFiles([
    await fixture('uno.pdf', 300), await fixture('grande.pdf', 300), await fixture('dos.pdf', 300),
  ]);
  await expect(row(page, 'grande.pdf').getByRole('alert')).toContainText('151 MB');
  await expect(row(page, 'grande.pdf').getByRole('alert')).toContainText('150 MB por archivo');
  await expect(action(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Quitar grande.pdf' }).click();
  await expect(action(page)).toBeEnabled();
});

test('cancels during the final file read, then attributes a read failure and allows recovery', async ({ page }) => {
  await page.goto('/es/merge');
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    let held = false;
    let failed = false;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'final.pdf') {
        if (!held) {
          held = true;
          await new Promise<void>(resolve => {
            window.addEventListener('merge-audit-release', () => resolve(), { once: true });
            document.body.setAttribute('data-audit-reading', 'true');
          });
        } else if (!failed) {
          failed = true;
          throw new DOMException('File unavailable', 'NotReadableError');
        }
      }
      return read.call(this);
    };
  });
  await picker(page).setInputFiles([await fixture('primero.pdf', 300), await fixture('final.pdf', 300)]);
  await action(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-audit-reading', 'true');
  await expect(page.getByRole('button', { name: 'Quitar todos' })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('merge-audit-release')));
  await expect(action(page)).toBeEnabled();
  await expect(result(page)).toHaveCount(0);
  await action(page).click();
  await expect(row(page, 'final.pdf').getByRole('alert')).toContainText('El navegador no pudo leer el archivo');
  await action(page).click();
  await expect(result(page)).toBeVisible();
});
