// Pembagi beban sederhana: satu alamat API di depan beberapa proses PHP.
// Server bawaan PHP di Windows hanya melayani satu request pada satu waktu, jadi
// tanpa ini request bersamaan tidak benar-benar berjalan paralel seperti di produksi.
const http = require('http')

module.exports = function startBalancer(port, targets) {
  const agent = new http.Agent({ keepAlive: false })
  const busy = targets.map(() => 0)
  const server = http.createServer((req, res) => {
    let i = 0
    for (let k = 1; k < targets.length; k++) if (busy[k] < busy[i]) i = k // proses yang paling senggang
    busy[i]++
    let selesai = false
    const lepas = () => { if (!selesai) { selesai = true; busy[i]-- } }
    const up = http.request({ host: '127.0.0.1', port: targets[i], method: req.method, path: req.url, headers: req.headers, agent }, (r) => {
      res.writeHead(r.statusCode, r.headers)
      r.pipe(res)
      r.on('end', lepas)
    })
    up.on('error', () => { lepas(); if (!res.headersSent) res.writeHead(502); res.end() })
    res.on('close', lepas)
    req.pipe(up)
  })
  return new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', 1024, () => ok(server)))
}
