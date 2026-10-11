import readline from 'node:readline';
const send = (x) => process.stdout.write(JSON.stringify(x) + '\n');
let pending;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.id === 'server-tool') {
    send({ id: pending, result: m });
    return;
  }
  if (m.method === 'stall') return;
  if (m.method === 'crash') process.exit(1);
  if (m.method === 'ask-tool') {
    pending = m.id;
    send({ id: 'server-tool', method: 'item/tool/call', params: {} });
    return;
  }
  if (m.method === 'notify') {
    const s =
      JSON.stringify({ method: 'example', params: { text: 'ok' } }) + '\n';
    process.stdout.write(s.slice(0, 8));
    process.stdout.write(s.slice(8));
  }
  send({ id: m.id, result: m.params ?? {} });
});
