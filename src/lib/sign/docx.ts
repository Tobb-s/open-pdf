import JSZip from 'jszip';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const DOCUMENT = 'word/document.xml';
const RELS = 'word/_rels/document.xml.rels';
const TYPES = '[Content_Types].xml';
const SETTINGS = 'word/settings.xml';
const EMU_PER_POINT = 12700;
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

type Anchor = {
  id: number;
  label: string;
  position: { horizontal: string; vertical: string; x: number; y: number; width: number };
};
export type DocxSigning = { kind: 'ready'; anchors: Anchor[] }
  | { kind: 'protected' | 'signed' | 'no-anchor' | 'unsupported' };

/** Read only targeted XML and cap its uncompressed size before passing it to the DOM. */
function readXml(zip: JSZip, path: string): Promise<XMLDocument> {
  const entry = zip.file(path);
  if (!entry || (entry.unsafeOriginalName && entry.unsafeOriginalName !== path)) {
    return Promise.reject(new Error('Missing DOCX part'));
  }
  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = [];
    // JSZip exposes internalStream at runtime but omits it from JSZipObject's declaration.
    const stream = (entry as JSZip.JSZipObject & {
      internalStream(type: 'string'): JSZip.JSZipStreamHelper<string>;
    }).internalStream('string');
    let count = 0;
    stream.on('data', (chunk: string) => {
      count += chunk.length;
      if (count > 8 * 1024 * 1024) {
        stream.pause();
        reject(new Error('DOCX XML part too large'));
      } else chunks.push(chunk);
    });
    stream.on('error', reject).on('end', () => resolve(chunks.join(''))).resume();
  }).then(parseXml);
}

function parseXml(source: string): XMLDocument {
  if (/<!DOCTYPE/i.test(source)) throw new Error('Unexpected DOCX doctype');
  const xml = new DOMParser().parseFromString(source, 'application/xml');
  if (xml.getElementsByTagNameNS('*', 'parsererror').length) throw new Error('Invalid DOCX XML');
  return xml;
}

function descendants(node: Document | Element, ns: string, name: string) {
  return Array.from(node.getElementsByTagNameNS(ns, name));
}

function child(node: Element, ns: string, name: string) {
  return Array.from(node.children).find(element => element.namespaceURI === ns && element.localName === name);
}

function textFor(paragraph: Element) {
  return descendants(paragraph, W, 't').map(text => text.textContent).join('').trim();
}

function offset(node: Element | undefined) {
  const value = (node && child(node, WP, 'posOffset')?.textContent)?.trim();
  return value && /^-?\d+$/.test(value) ? Number(value) : NaN;
}

function existingRule(paragraph: Element): Anchor['position'] | undefined {
  for (const anchor of descendants(paragraph, WP, 'anchor')) {
    const extent = child(anchor, WP, 'extent');
    const horizontal = child(anchor, WP, 'positionH');
    const vertical = child(anchor, WP, 'positionV');
    const x = offset(horizontal);
    const y = offset(vertical);
    const width = Number(extent?.getAttribute('cx'));
    if (extent?.getAttribute('cy') === '0' && horizontal?.getAttribute('relativeFrom') === 'column' &&
        vertical?.getAttribute('relativeFrom') === 'paragraph' &&
        Number.isFinite(x) && x >= 0 && Number.isFinite(y) && y >= 0 && width >= 60 * EMU_PER_POINT) {
      return { horizontal: 'column', vertical: 'paragraph', x, y, width };
    }
  }
}

const signatureLabel = /^(?:(?:firma|assinatura)(?:\s+(?:de la|del|de|da|do))?(?:\s+[^:]{1,70})?|signature(?:\s+of\s+[^:]{1,70})?|[^:]{1,70}\s+signature)\s*:?$/iu;

function findAnchors(paragraphs: Element[]) {
  const anchors: Anchor[] = [];
  paragraphs.forEach((p, index) => {
    const label = textFor(p);
    if (!signatureLabel.test(label)) return;
    const rule = existingRule(p);
    if (rule) {
      anchors.push({ id: index, label, position: rule });
      return;
    }
    const line = paragraphs[index - 1];
    if (line?.nextElementSibling === p && /^_{8,}$/.test(textFor(line)) &&
        Array.from(line.children).every(node => node.namespaceURI === W && ['pPr', 'r'].includes(node.localName))) {
      anchors.push({ id: index - 1, label, position: {
        horizontal: 'character', vertical: 'line', x: 2 * EMU_PER_POINT, y: 11 * EMU_PER_POINT,
        width: Math.min(135, textFor(line).length * 4) * EMU_PER_POINT,
      } });
    }
  });
  return anchors;
}

async function openForSigning(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const rootRels = await readXml(zip, '_rels/.rels');
  const rootLinks = descendants(rootRels, REL, 'Relationship');
  if (Object.keys(zip.files).some(path => /(?:^|\/)_xmlsignatures\//i.test(path)) ||
      rootLinks.some(link => link.getAttribute('Type')?.includes('/digital-signature/'))) {
    return { kind: 'signed' } as const;
  }
  const mainLinks = rootLinks.filter(link => link.getAttribute('Type') === R + '/officeDocument');
  if (mainLinks.length !== 1 || mainLinks[0].getAttribute('TargetMode') === 'External' ||
      mainLinks[0].getAttribute('Target')?.replace(/^\//, '') !== DOCUMENT) {
    throw new Error('Unsupported Word package');
  }
  const [doc, rels, types] = await Promise.all([readXml(zip, DOCUMENT), readXml(zip, RELS), readXml(zip, TYPES)]);
  const mainType = descendants(types, CT, 'Override').find(part => part.getAttribute('PartName') === '/' + DOCUMENT)?.getAttribute('ContentType');
  const body = child(doc.documentElement, W, 'body');
  if (!body || mainType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml' ||
      rels.documentElement.namespaceURI !== REL || types.documentElement.namespaceURI !== CT) {
    throw new Error('Unsupported DOCX structure');
  }
  const settingsLinks = descendants(rels, REL, 'Relationship').filter(link => link.getAttribute('Type') === R + '/settings');
  if (settingsLinks.length > 1 || settingsLinks.some(link => link.getAttribute('TargetMode') === 'External' ||
      !['settings.xml', '/word/settings.xml'].includes(link.getAttribute('Target') ?? ''))) {
    throw new Error('Unsupported settings relationship');
  }
  if (settingsLinks.length || zip.file(SETTINGS)) {
    const settings = await readXml(zip, SETTINGS);
    if (settings.documentElement.namespaceURI !== W || settings.documentElement.localName !== 'settings') {
      throw new Error('Unsupported settings part');
    }
    if (descendants(settings, W, 'writeProtection').length ||
        descendants(settings, W, 'documentProtection').some(node => {
          const enforced = node.getAttributeNS(W, 'enforcement');
          return enforced === null || !['0', 'false', 'off'].includes(enforced);
        })) {
      return { kind: 'protected' } as const;
    }
  }
  const paragraphs = Array.from(body.children).filter(node => node.namespaceURI === W && node.localName === 'p');
  const anchors = findAnchors(paragraphs);
  if (!anchors.length) return { kind: 'no-anchor' } as const;
  return { kind: 'ready' as const, zip, doc, rels, types, paragraphs, anchors };
}

export async function inspectDocx(bytes: Uint8Array): Promise<DocxSigning> {
  try {
    const result = await openForSigning(bytes);
    return result.kind === 'ready' ? { kind: 'ready', anchors: result.anchors } : result;
  } catch { return { kind: 'unsupported' }; }
}

function drawingXml(anchor: Anchor, relationship: string, drawingId: number, width: number, height: number) {
  const { horizontal, vertical, x, y } = anchor.position;
  return parseXml(`<w:r xmlns:w="${W}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}" xmlns:r="${R}">
    <w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="251660000"
      behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="${horizontal}"><wp:posOffset>${x}</wp:posOffset></wp:positionH>
      <wp:positionV relativeFrom="${vertical}"><wp:posOffset>${y - height}</wp:posOffset></wp:positionV>
      <wp:extent cx="${width}" cy="${height}"/>
      <wp:wrapNone/>
      <wp:docPr id="${drawingId}" name="OpenPDF Signature ${drawingId}"/>
      <wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
      <a:graphic><a:graphicData uri="${PIC}"><pic:pic>
        <pic:nvPicPr><pic:cNvPr id="0" name="OpenPDF Signature"/><pic:cNvPicPr/></pic:nvPicPr>
        <pic:blipFill><a:blip r:embed="${relationship}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
        <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
      </pic:pic></a:graphicData></a:graphic>
    </wp:anchor></w:drawing></w:r>`).documentElement;
}

export async function exportSignedDocx(
  source: Uint8Array, anchorId: number, stamp: { bytes: Uint8Array; width: number; height: number },
) {
  // Recheck the original package at export. The UI's eligibility check is for feedback only.
  const result = await openForSigning(source);
  if (result.kind !== 'ready') throw new Error('DOCX signing unavailable');
  const { zip, doc, rels, types, paragraphs } = result;
  const anchor = result.anchors.find(item => item.id === anchorId);
  if (!anchor || !stamp.width || !stamp.height) throw new Error('Invalid DOCX signing placement');

  let drawingId = 1;
  const existing = new Set(descendants(doc, WP, 'docPr').map(node => Number(node.getAttribute('id'))));
  while (existing.has(drawingId)) drawingId++;
  const id = crypto.randomUUID().replaceAll('-', '');
  const relationship = 'rIdOpenPdf' + id;
  const media = 'media/openpdf-signature-' + id + '.png';
  const link = rels.createElementNS(REL, 'Relationship');
  link.setAttribute('Id', relationship);
  link.setAttribute('Type', R + '/image');
  link.setAttribute('Target', media);
  rels.documentElement.append(link);
  const contentType = types.createElementNS(CT, 'Override');
  contentType.setAttribute('PartName', '/word/' + media);
  contentType.setAttribute('ContentType', 'image/png');
  types.documentElement.append(contentType);

  const scale = Math.min(anchor.position.width / stamp.width, 26 * EMU_PER_POINT / stamp.height);
  const drawing = doc.importNode(drawingXml(anchor, relationship, drawingId,
    Math.round(stamp.width * scale), Math.round(stamp.height * scale)), true);
  const paragraph = paragraphs[anchor.id];
  if (anchor.position.horizontal === 'character') {
    const properties = child(paragraph, W, 'pPr');
    paragraph.insertBefore(drawing, properties ? properties.nextSibling : paragraph.firstChild);
  } else paragraph.append(drawing);
  const serializer = new XMLSerializer();
  zip.file(DOCUMENT, serializer.serializeToString(doc));
  zip.file(RELS, serializer.serializeToString(rels));
  zip.file(TYPES, serializer.serializeToString(types));
  zip.file('word/' + media, stamp.bytes);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
