// Unit test logika murni: tanpa database, browser, maupun jaringan (aturan Modul 1).
// Pola Arrange - Act - Assert, nilai uji memakai Equivalence Partitioning dan Boundary Value Analysis.
const fs = require('fs')
const os = require('os')
const path = require('path')
const express = require('express')
const supertest = require('supertest')

const ROOT = path.resolve(__dirname, '..', '..')
const muat = (p) => import(`file://${path.join(ROOT, p).replace(/\\/g, '/')}`)

describe('Frontend: roomUtils.js', () => {
  let u
  beforeAll(async () => { u = await muat('Front/Front/src/api/roomUtils.js') })

  test.each([[0, 'Rp 0'], [500000, 'Rp 500.000'], ['1500000.00', 'Rp 1.500.000']])('UT-01 formatPrice(%s) menjadi "%s"', (harga, hasil) => {
    expect(u.formatPrice(harga)).toBe(hasil)
  })

  test.each([[-1, false], [0, false], [1, true]])('UT-02 isRoomAvailable dengan stok %s: %s (nilai batas)', (stock, hasil) => {
    expect(u.isRoomAvailable({ stock })).toBe(hasil)
  })

  test('UT-03 roomFacilities menerima array, JSON string, JSON rusak, dan data kosong', () => {
    expect(u.roomFacilities({ facilities: ['AC'] })).toEqual(['AC'])
    expect(u.roomFacilities({ facilities: '["AC","WiFi"]' })).toEqual(['AC', 'WiFi'])
    expect(u.roomFacilities({ facilities: '[rusak' })).toEqual([])
    expect(u.roomFacilities(null)).toEqual([])
  })

  test('UT-04 statusLabel menerjemahkan status kamar ke bahasa Indonesia', () => {
    expect(['available', 'booked', 'maintenance', 'lain'].map(u.statusLabel)).toEqual(['Tersedia', 'Terisi', 'Perawatan', 'lain'])
  })

  test('UT-05 roomImage memakai gambar cadangan bila kamar tidak punya gambar', () => {
    expect(u.roomImage({ image: '/a.jpg' })).toBe('/a.jpg')
    expect(u.roomImage({ image: null })).toMatch(/^https:/)
  })
})

describe('Realtime server: POST /broadcast (Supertest langsung ke app Express di memori)', () => {
  let app, terkirim
  beforeAll(async () => {
    const { createBroadcastRouter } = await muat('realtime-server/src/http/broadcast.js')
    const catat = (room) => (event, data) => terkirim.push({ room, event, data })
    const io = { emit: catat(null), to: (room) => ({ emit: catat(room) }) } // pengganti Socket.IO
    app = express()
    app.use(express.json())
    app.post('/broadcast', createBroadcastRouter(io, 'rahasia'))
    app.post('/tanpa-secret', createBroadcastRouter(io, ''))
  })
  beforeEach(() => { terkirim = [] })
  const kirim = (body, secret = 'rahasia', url = '/broadcast') => supertest(app).post(url).set('X-Socket-Secret', secret).send(body)

  test('UT-06 secret salah atau secret server kosong: 401 dan tidak ada event terkirim', async () => {
    expect((await kirim({ event: 'room:updated' }, 'salah')).status).toBe(401)
    expect((await kirim({ event: 'room:updated' }, '', '/tanpa-secret')).status).toBe(401)
    expect(terkirim).toEqual([])
  })

  test.each([['event kosong', {}], ['event bukan string', { event: 123 }], ['room tidak diizinkan', { event: 'x', room: 'rahasia' }]])('UT-07 body tidak valid (%s): 422', async (_k, body) => {
    expect((await kirim(body)).status).toBe(422)
    expect(terkirim).toEqual([])
  })

  test('UT-08 broadcast valid ke room admin dan ke semua klien', async () => {
    expect((await kirim({ event: 'booking:created', data: { id: 1 }, room: 'admin' })).status).toBe(200)
    expect((await kirim({ event: 'room:updated', data: { id: 2 } })).status).toBe(200)
    expect(terkirim).toEqual([{ room: 'admin', event: 'booking:created', data: { id: 1 } }, { room: null, event: 'room:updated', data: { id: 2 } }])
  })
})

describe('Realtime server: verifikasi token, middleware, envelope, dan penyimpanan chat', () => {
  const fetchAsli = global.fetch
  let verifyToken, authMiddleware, createEnvelope, chat
  beforeAll(async () => {
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'sikos-unit-'))) // messages.json ditulis di folder sementara
    ;({ verifyToken } = await muat('realtime-server/src/auth/verifyToken.js'))
    ;({ authMiddleware } = await muat('realtime-server/src/socket/middleware.js'))
    ;({ createEnvelope } = await muat('realtime-server/src/events.js'))
    chat = await muat('realtime-server/src/socket/chatStore.js')
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { global.fetch = fetchAsli })
  afterAll(() => { process.chdir(path.join(ROOT, 'testing')); jest.restoreAllMocks() })
  const balas = (ok, body) => { global.fetch = jest.fn(async () => ({ ok, json: async () => body })) }

  test.each([[''], ['null'], ['undefined'], [null], [12345]])('UT-09 verifyToken(%p) langsung null tanpa memanggil API', async (token) => {
    balas(true, { id: 1 })
    expect(await verifyToken(token)).toBeNull()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('UT-10 verifyToken: token valid, ditolak API, respons tanpa id, dan API mati', async () => {
    balas(true, { id: 7, name: 'Budi', email: 'b@x.id', phone: '08' })
    expect(await verifyToken('abc')).toEqual({ id: 7, role: 'user', email: 'b@x.id', name: 'Budi' })
    balas(false, {}); expect(await verifyToken('abc')).toBeNull()
    balas(true, {}); expect(await verifyToken('abc')).toBeNull()
    global.fetch = jest.fn(async () => { throw new Error('API mati') }); expect(await verifyToken('abc')).toBeNull()
  })

  test('UT-11 middleware socket: token kosong atau ditolak menjadi tamu, token valid menyimpan user', async () => {
    const masuk = (token) => new Promise((res) => { const s = { handshake: { auth: { token } }, data: {} }; authMiddleware(s, () => res(s.data.user)) })
    expect(await masuk('')).toBeNull()
    balas(false, {}); expect(await masuk('abc')).toBeNull()
    balas(true, { id: 1, role: 'admin', name: 'A', email: 'a@x.id' }); expect((await masuk('abc')).role).toBe('admin')
  })

  test('UT-12 createEnvelope membungkus payload dengan versi dan waktu', () => {
    const e = createEnvelope('room:updated', { id: 1 })
    expect(e).toEqual({ type: 'room:updated', payload: { id: 1 }, meta: { version: 1, timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) } })
  })

  test('UT-13 chatStore: simpan, urutkan thread terbaru, hapus satu, hapus semua', () => {
    chat.addMessage(1, { role: 'user', senderName: 'Budi', text: 'halo', timestamp: '2026-01-01T00:00:00Z' })
    chat.addMessage(2, { role: 'admin', text: 'info', timestamp: '2026-01-02T00:00:00Z' })
    expect(chat.getChatHistory(1)).toHaveLength(1)
    expect(chat.getChatHistory(99)).toEqual([])
    expect(chat.getChatThreads().map((t) => [t.userId, t.userName])).toEqual([[2, 'Penghuni #2'], [1, 'Budi']])
    expect(JSON.parse(fs.readFileSync('messages.json', 'utf8'))).toHaveProperty('1')
    expect(chat.deleteChatSession(1)).toBe(true)
    expect(chat.deleteChatSession(1)).toBe(false)
    chat.deleteAllChats()
    expect(chat.getChatThreads()).toEqual([])
  })
})
