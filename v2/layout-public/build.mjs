// Build a standalone public module from an explicit allowlist. No Deploy API or Plan files.
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const files = {};
let page = read('../public/landmark.html');
for (const name of ['campus-three', 'campus-render', 'campus-paths', 'campus-model']) {
  files['/landmark-assets/' + name + '.js'] = read('../public/' + name + '.js');
  page = page.replace('./' + name + '.js', '/landmark-assets/' + name + '.js');
}
files['/landmark-assets/bridge.js'] = read('bridge.js');
files['/landmark'] = page.replace('</body>', '<script src="/landmark-assets/bridge.js"></script></body>');
process.stdout.write('const files=' + JSON.stringify(files) + ';\n' + read('worker.js'));
