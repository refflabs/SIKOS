// SIT: integrasi Auth (Laravel) <-> Database <-> Realtime server (Socket.IO)
const { test, expect } = require('@playwright/test')
const { resetDb, getOtp, tokenFor, userId, getRoom } = require('../helpers/db')
const { connectSocket } = require('../helpers/browser')
const { API } = require('../config')

test.beforeEach(resetDb)
const auth = (t) => ({ Authorization: `Bearer ${t}`, Accept: 'application/json' })

test('SIT-01 register, OTP dari database, verifikasi, lalu token diterima API dan realtime server', async ({ request }) => {
  const data = { name: 'Dewi Penyewa', email: 'dewi@sikos.test', phone: '081234567890', password: 'Rahasia@123', password_confirmation: 'Rahasia@123' }
  expect((await request.post(`${API}/register`, { data })).status()).toBe(201)
  const ver = await request.post(`${API}/verify`, { data: { email: data.email, otp: await getOtp(data.email) } })
  expect(ver.status()).toBe(200)
  const { token, user } = await ver.json()

  expect((await (await request.get(`${API}/me`, { headers: auth(token) })).json()).email).toBe(data.email)

  const admin = await connectSocket(await tokenFor('admin'))
  const dewi = await connectSocket(token)
  const { users } = await admin.ask('presence:get_online_users')
  expect(users).toContainEqual(expect.objectContaining({ userId: user.id, name: data.name, role: 'user' }))
  dewi.close(); admin.close()
})

test('SIT-02 channel admin di realtime server hanya bisa dibuka oleh token admin', async () => {
  const tamu = await connectSocket(null)
  const penyewa = await connectSocket(await tokenFor('tenant'))
  const admin = await connectSocket(await tokenFor('admin'))
  expect((await tamu.ask('client:subscribe', { channels: ['admin'] })).ok).toBe(false)
  expect((await penyewa.ask('client:subscribe', { channels: ['admin'] })).ok).toBe(false)
  expect(await admin.ask('client:subscribe', { channels: ['admin'] })).toEqual({ ok: true, joined: ['admin'], errors: [] })
  tamu.close(); penyewa.close(); admin.close()
})

test('SIT-03 chat penyewa diterima admin dan riwayatnya tersimpan', async () => {
  const penyewa = await connectSocket(await tokenFor('tenant'))
  const admin = await connectSocket(await tokenFor('admin'))
  await admin.ask('client:subscribe', { channels: ['admin'] })
  const teks = `Halo Pak RT ${Date.now()}`
  expect((await penyewa.ask('chat:send_message', { text: teks })).ok).toBe(true)
  await admin.waitEvent('chat:message_received', (m) => m.text === teks && m.senderName === 'Budi Penyewa')
  const riwayat = await admin.ask('chat:get_history', { userId: await userId('tenant') })
  expect(riwayat.map((m) => m.text)).toContain(teks)
  penyewa.close(); admin.close()
})
