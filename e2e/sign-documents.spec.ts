import { expect, test, type Page } from '@playwright/test';
import { Document, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, degrees } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const upload = (page: Page) => page.locator('#sign-documents-input');
const preview = (page: Page) => page.locator('canvas[aria-label="Vista previa del documento"]');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function samplePdf() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Documento de trabajo');
  await pdf.attach(new Uint8Array([1, 2, 3]), 'original.bin');
  pdf.addPage([612, 792]).drawText('Original first page', { x: 40, y: 450 });
  const rotated = pdf.addPage([612, 792]);
  rotated.setRotation(degrees(90));
  rotated.setCropBox(28, 44, 548, 690);
  rotated.drawText('Original rotated page', { x: 48, y: 530 });
  return Buffer.from(await pdf.save());
}

async function readDownload(page: Page, label: string) {
  const event = page.waitForEvent('download');
  await button(page, label).click();
  const download = await event;
  expect(await download.failure()).toBeNull();
  return readFile((await download.path())!);
}

async function checkPdf(bytes: Buffer, pages: number, signedPage: number, method: string, text: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: resolve('node_modules/pdfjs-dist/standard_fonts').replaceAll('\\', '/') + '/',
  });
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(pages);
    const page = await pdf.getPage(signedPage);
    const items = (await page.getTextContent()).items.flatMap(value => 'str' in value ? [value.str] : []);
    expect(items.join(' ')).toContain(text);
    const attachments = await pdf.getAttachments();
    const audits = Array.from(attachments ?? []).filter(([, attachment]) => attachment.filename.startsWith('openpdf-signature-audit-'));
    expect(audits).toHaveLength(1);
    const record = await pdf.getAttachmentContent(audits[0][0]);
    expect(JSON.parse(new TextDecoder().decode(record ?? undefined))).toMatchObject({
      page: signedPage, signer: 'María Pérez', method, certificateBased: false,
    });
    if (pages === 2) {
      expect(await pdf.getAttachmentContent('original.bin')).toEqual(new Uint8Array([1, 2, 3]));
      expect(page.rotate).toBe(90);
      expect(page.view).toEqual([28, 44, 576, 734]);
    }
  } finally { await task.destroy(); }
}

test('sign a PDF and Word on consecutive documents and export both', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.goto('/es');
  await page.getByRole('link', { name: /Firmar documentos/ }).first().click();
  await expect(page).toHaveURL(/\/es\/sign$/);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  const word = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Constancia de prueba Word')] }] }));
  await upload(page).setInputFiles([
    { name: 'constancia.pdf', mimeType: 'application/pdf', buffer: await samplePdf() },
    { name: 'constancia.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: word },
  ]);
  await expect(page.getByText('Convertido desde Word')).toBeVisible({ timeout: 195_000 });
  await page.getByLabel('Nombre del firmante').fill('María Pérez');
  await page.getByLabel('Estilo').selectOption('handwritten');
  await button(page, 'Usar esta firma').click();
  await page.getByText('Datos opcionales', { exact: true }).click();
  await page.getByLabel('Aclaración').fill('María Pérez');
  await page.getByLabel('DNI', { exact: true }).fill('00000000');
  await page.getByLabel('Cargo').fill('Analista');
  await page.getByLabel('Mostrar la fecha').check();
  await button(page, 'Siguiente').click();
  await expect(page.getByText('Página 2 de 2')).toBeVisible();
  await expect(preview(page)).toBeVisible();
  await button(page, 'Colocar firma en el centro').click();
  const placed = button(page, 'Firma colocada 1');
  await expect(placed).toBeVisible();
  const before = await placed.boundingBox();
  await placed.scrollIntoViewIfNeeded();
  const visible = (await placed.boundingBox())!;
  await page.mouse.move(visible.x + visible.width / 2, visible.y + visible.height / 2);
  await page.mouse.down();
  await page.mouse.move(visible.x + visible.width / 2 + 25, visible.y + visible.height / 2 + 25, { steps: 5 });
  await page.mouse.up();
  expect((await placed.boundingBox())!.x).toBeGreaterThan(before!.x + 15);
  await page.getByLabel('Tamaño de la firma').fill('45');
  expect((await placed.boundingBox())!.width).toBeGreaterThan(before!.width);
  const signed = await readDownload(page, 'Descargar PDF firmado');
  await checkPdf(signed, 2, 2, 'typed', 'Original rotated page');
  await info.attach('PDF firmado con página rotada', { body: signed, contentType: 'application/pdf' });
  await page.getByRole('button', { name: /^constancia\.docx/ }).click();
  await button(page, 'Colocar firma en el centro').click();
  const zip = await JSZip.loadAsync(await readDownload(page, 'Descargar firmados en ZIP'));
  expect(Object.keys(zip.files).sort()).toEqual(['constancia_firmado (2).pdf', 'constancia_firmado.pdf']);
  await checkPdf(await zip.files['constancia_firmado (2).pdf'].async('nodebuffer'), 1, 1, 'typed', 'Constancia de prueba Word');
});

test('invalid files can be removed and image or drawn signatures can replace a placement', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/es/sign');
  await upload(page).setInputFiles([
    { name: 'error.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') },
    { name: 'correcto.pdf', mimeType: 'application/pdf', buffer: await samplePdf() },
  ]);
  await expect(page.getByText(/No pudimos abrir este PDF/)).toBeVisible();
  await button(page, 'Quitar error.pdf').click();
  await expect(preview(page)).toBeVisible();
  await page.getByLabel('Nombre del firmante').fill('María Pérez');
  await button(page, 'Dibujar').click();
  const pad = page.getByLabel('Área para dibujar la firma');
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 15, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 20, { steps: 8 });
  await page.mouse.move(box.x + 150, box.y + 40, { steps: 8 });
  await page.mouse.up();
  const png = Buffer.from((await pad.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())).split(',')[1], 'base64');
  await button(page, 'Usar esta firma').click();
  await button(page, 'Colocar firma en el centro').click();
  await button(page, 'Quitar firma').click();
  await expect(button(page, 'Descargar PDF firmado')).toHaveCount(0);
  await button(page, 'Cambiar firma').click();
  await button(page, 'Imagen').click();
  await page.getByLabel('Elegir imagen de firma').setInputFiles({ name: 'firma.png', mimeType: 'image/png', buffer: png });
  await button(page, 'Colocar firma en el centro').click();
  await expect(button(page, 'Firma colocada 1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('DOCX signing preserves the source package and refuses protected Word editing', async ({ page }) => {
  test.setTimeout(240_000);
  const editable = await Packer.toBuffer(new Document({ sections: [{ children: [
    new Paragraph('Constancia editable'),
    new Paragraph('____________________________'),
    new Paragraph('Firma del trabajador'),
  ] }] }));
  const fixture = await JSZip.loadAsync(editable);
  const settings = (await fixture.file('word/settings.xml')!.async('string'))
    .replace('</w:settings>', '<w:documentProtection w:edit="forms" w:enforcement="1"/></w:settings>');
  fixture.file('word/settings.xml', settings);
  const protectedDocx = await fixture.generateAsync({ type: 'nodebuffer' });
  await page.goto('/es/sign');
  await upload(page).setInputFiles([
    { name: 'editable.docx', mimeType: docxMime, buffer: editable },
    { name: 'protegido.docx', mimeType: docxMime, buffer: protectedDocx },
  ]);
  await expect(page.getByText('Convertido desde Word', { exact: true })).toHaveCount(2, { timeout: 195_000 });
  await page.getByLabel('Nombre del firmante').fill('María Pérez');
  await button(page, 'Usar esta firma').click();
  await expect(page.getByLabel('Línea de firma en Word').locator('option:checked')).toHaveText('Firma del trabajador');
  const pending = page.waitForEvent('download');
  await button(page, 'Descargar DOCX firmado').click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('editable_firmado.docx');
  expect(await download.failure()).toBeNull();
  const original = await JSZip.loadAsync(editable);
  const out = await JSZip.loadAsync(await readFile((await download.path())!), { checkCRC32: true });
  const documentXml = await out.file('word/document.xml')!.async('string');
  expect(documentXml).toContain('OpenPDF Signature');
  expect(documentXml).toContain('Constancia editable');
  const images = Object.keys(out.files).filter(name => /^word\/media\/openpdf-signature-.*\.png$/.test(name));
  expect(images).toHaveLength(1);
  expect(await out.file('word/_rels/document.xml.rels')!.async('string')).toContain(images[0].replace(/^word\//, ''));
  const changed = new Set(['[Content_Types].xml', 'word/document.xml', 'word/_rels/document.xml.rels']);
  for (const entry of Object.values(original.files)) {
    if (!entry.dir && !changed.has(entry.name)) {
      expect(await out.file(entry.name)!.async('uint8array'), entry.name).toEqual(await entry.async('uint8array'));
    }
  }
  await page.getByRole('button', { name: /^protegido\.docx/ }).click();
  await expect(page.getByText(/El Word tiene restricciones de edición/)).toBeVisible();
  await expect(button(page, 'Descargar DOCX firmado')).toHaveCount(0);
  await button(page, 'Colocar firma en el centro').click();
  await checkPdf(await readDownload(page, 'Descargar PDF firmado'), 1, 1, 'typed', 'Constancia editable');
});
