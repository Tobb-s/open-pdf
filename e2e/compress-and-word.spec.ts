import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';

test('cancelling compression during the final file read discards the result and allows a retry', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 460]).drawText('CANCEL TEST', { x: 30, y: 400 });
  await page.goto('/es/compress');
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    let reads = 0;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'cancel.pdf' && ++reads === 3) {
        await new Promise<void>(resolve => {
          window.addEventListener('openpdf-finish-test-read', () => resolve(), { once: true });
          document.body.dataset.testReadPending = 'yes';
        });
      }
      return read.call(this);
    };
  });
  await page.locator('#compress-file-input').setInputFiles({
    name: 'cancel.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });
  const compress = page.getByRole('button', { name: 'Comprimir PDF', exact: true });
  const download = page.getByRole('button', { name: /^(Descargar|Descargarlo igual)$/ });
  await compress.click();
  await expect(page.locator('body')).toHaveAttribute('data-test-read-pending', 'yes');
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('openpdf-finish-test-read')));
  await expect(compress).toBeEnabled();
  await expect(download).toHaveCount(0);
  await compress.click();
  const pending = page.waitForEvent('download');
  await download.click();
  const result = await pending;
  expect((await PDFDocument.load(await readFile((await result.path())!))).getPageCount()).toBe(1);
});

test('PDF to Word explains omitted content and still exports the editable text', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage([320, 460]).drawText('EDITORIAL TEST', { x: 30, y: 400 });
  pdf.addPage([320, 460]).drawRectangle({ x: 40, y: 40, width: 100, height: 100 });
  await page.goto('/es/pdf-to-word');
  await page.locator('#pdf-to-word-file-input').setInputFiles({
    name: 'mixed.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
  });
  await page.getByRole('button', { name: 'Convertir a Word', exact: true }).click();
  await expect(page.getByText(/No se encontró texto en 1 de 2 páginas del PDF/)).toContainText('Word reorganiza el texto extraído');
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar .docx', exact: true }).click();
  const result = await pending;
  const zip = await JSZip.loadAsync(await readFile((await result.path())!));
  const xml = await zip.file('word/document.xml')!.async('string');
  expect(xml).toContain('EDITORIAL TEST');
  expect(xml).not.toMatch(/w:type="page"|w:pageBreakBefore/);
});
