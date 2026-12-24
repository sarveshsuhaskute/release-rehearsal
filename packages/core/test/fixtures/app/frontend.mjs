// A one-page app. Options: send=<request field name>
import { createServer } from 'node:http';
const option = (name, fallback) => process.argv.find((a) => a.startsWith(`${name}=`))?.split('=')[1] ?? fallback;
const send = option('send', 'phone');
const page = `<!doctype html><title>Contacts</title><h1 data-testid="title">Contacts</h1>
<input data-testid="name"><input data-testid="phone"><select data-testid="kind"></select>
<button data-testid="save">Save</button><p data-testid="message"></p><table></table>
<script>
const id = (n) => document.querySelector('[data-testid=' + n + ']');
fetch('/api/kinds').then((r) => r.json()).then((all) => { id('kind').innerHTML = all.map((k) => '<option value="' + k.code + '">' + k.label + '</option>').join(''); });
async function list() {
  const rows = await (await fetch('/api/contacts')).json();
  document.querySelector('table').innerHTML = rows.map((r) => '<tr><td>' + r.name + '</td><td data-testid="phone-cell">' + (r.${send} ?? '') + '</td></tr>').join('');
}
list();
id('save').onclick = async () => {
  const res = await fetch('/api/contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: id('name').value, ${send}: id('phone').value, kind: id('kind').value }) });
  id('message').textContent = res.ok ? 'Saved' : 'Failed';
  list();
};
</script>`;
const moved = '<!doctype html><title>Moved</title><script>location.href = "/"</script>'; // redirects after it was loaded
createServer((req, res) => res.setHeader('content-type', 'text/html').end(req.url === '/moved' ? moved : page)).listen(process.env.PORT, '127.0.0.1');
