import { makeServer } from './server.js';

const server = makeServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const url = `http://127.0.0.1:${server.address().port}/api/inspections`;
  for (const [name, body] of [
    ['finding', JSON.stringify({ code: '<main>\n<img src="x.png">' })],
    ['clean', JSON.stringify({ code: '<img src="x.png" alt="">' })],
    ['skipped', JSON.stringify({ code: 'const answer = 42;' })],
    ['empty', JSON.stringify({ code: ' ' })],
    ['unreadable', '{bad']
  ]) {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const data = await response.json();
    if (data.inspectionId) data.inspectionId = '<generated UUID>';
    for (const finding of data.findings || []) finding.findingId = '<generated UUID>:1';
    console.log(`${name} HTTP ${response.status} ${JSON.stringify(data)}`);
  }
} finally {
  await new Promise(resolve => server.close(resolve));
}
