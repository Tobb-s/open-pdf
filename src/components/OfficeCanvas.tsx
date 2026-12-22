/** LibreOffice's Qt runtime requires a real canvas even in headless conversion. */
export default function OfficeCanvas() {
  return <canvas id="qtcanvas" width={16} height={16} aria-hidden="true" tabIndex={-1}
    style={{ position: 'absolute', left: -9999, top: 0, width: 16, height: 16 }} />;
}
