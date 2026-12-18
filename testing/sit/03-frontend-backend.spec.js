// SIT: integrasi Frontend React <-> REST API <-> Database <-> Realtime
const { test, expect } = require('@playwright/test')
const { resetDb, q, tokenFor, insertBooking } = require('../helpers/db')
const { sessionAs } = require('../helpers/browser')
const { API } = require('../config')

test.beforeEach(resetDb)

test('SIT-10 katalog di frontend menampilkan data kamar yang sama dengan database', async ({ page, context }) => {
  await sessionAs(context, 'tenant')
  const rooms = await q('select name, price, stock from rooms order by id')
  await page.goto('/rooms')
  for (const r of rooms) {
    const kartu = page.getByRole('article').filter({ has: page.getByRole('heading', { name: r.name, exact: true }) })
    await expect(kartu).toContainText(`Rp ${Number(r.price).toLocaleString('id-ID')}`)
    await expect(kartu).toContainText(r.stock > 0 ? `${r.stock} kamar tersedia` : 'Tidak tersedia')
  }
})

test('SIT-11 stok di halaman publik ikut berubah tanpa reload saat ada booking baru', async ({ page, context, request }) => {
  await sessionAs(context, 'tenant')
  await page.goto('/rooms')
  const kartu = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Kamar Kosongan', exact: true }) })
  await expect(kartu).toContainText('10 kamar tersedia')
  await request.post(`${API}/bookings`, { headers: { Authorization: `Bearer ${await tokenFor('other')}`, Accept: 'application/json' }, data: { room_id: 1, check_in: '2027-01-10', duration_months: 1 } })
  await expect(kartu).toContainText('9 kamar tersedia')
})

test('SIT-12 token tidak valid: API menolak, frontend menghapus sesi dan kembali ke login', async ({ page, context }) => {
  await sessionAs(context, 'admin')
  await q('delete from personal_access_tokens')
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/login$/)
  // Diulang otomatis karena frontend masih bisa melakukan navigasi ke /login saat dicek
  await expect(async () => {
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull()
  }).toPass({ timeout: 10000 })
})

test('SIT-13 tabel pembayaran admin menandai booking yang sudah unggah bukti sebagai "Verifikasi"', async ({ page, context }) => {
  const id = await insertBooking({ user: 'tenant', receipt: 'http://127.0.0.1:8010/images/kosongan.jpg' })
  await sessionAs(context, 'admin')
  await page.goto('/dashboard?tab=payments')
  const baris = page.getByRole('row').filter({ hasText: `#${id}` })
  await expect(baris).toContainText('Budi Penyewa')
  await expect(baris).toContainText('Verifikasi', { timeout: 5000 })
})

test('SIT-14 tombol "Unduh CSV" di dashboard admin berhasil mengambil laporan dari API', async ({ page, context }) => {
  await insertBooking({ user: 'tenant', status: 'accepted' })
  await sessionAs(context, 'admin')
  await page.goto('/dashboard?tab=payments')
  const respons = context.waitForEvent('response', (r) => r.url().includes('/payments/export'))
  await page.getByRole('button', { name: 'Unduh CSV' }).click()
  expect((await respons).status()).toBe(200)
})

test('SIT-15 isi bukti bayar yang memuat HTML/script tidak boleh dijalankan browser penyewa', async ({ page, context, request }) => {
  const id = await insertBooking({ user: 'tenant' })
  // Kode uji tidak berbahaya: hanya mengubah judul jendela bila sampai dieksekusi.
  const isi = `x" onerror="document.title='SCRIPT JALAN'`
  await request.post(`${API}/bookings/${id}/payment-receipt`, { headers: { Authorization: `Bearer ${await tokenFor('tenant')}`, Accept: 'application/json' }, data: { image: isi } })
  await sessionAs(context, 'tenant')
  await page.goto('/?tab=payments')
  const jendela = context.waitForEvent('page')
  await page.getByRole('button', { name: 'Lihat Bukti' }).click()
  const bukti = await jendela
  await bukti.waitForFunction(() => document.images[0]?.complete)
  expect(await bukti.evaluate(() => document.title)).not.toBe('SCRIPT JALAN')
})
