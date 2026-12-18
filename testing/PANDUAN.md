# Panduan Menjalankan Automation Testing SIKOS (Windows, cmd)

Semua tes berjalan di database PostgreSQL lokal yang terpisah. Port-nya 8010, 5180, 6011, dan 54329,
jadi tidak bentrok dengan server development. Supabase dan sikos.biz.id tidak tersentuh walaupun
`Backend/.env` mengarah ke sana, karena pengaturannya ditimpa khusus untuk testing.

## 1. Persiapan (sekali saja)

Salin folder `testing` ke dalam folder project, sehingga menjadi `D:\Project\SIKOS\testing`.

```bat
cd /d D:\Project\SIKOS\Backend
composer install
cd /d D:\Project\SIKOS\Front\Front
npm install
cd /d D:\Project\SIKOS\realtime-server
npm install
cd /d D:\Project\SIKOS\testing
npm install
npx playwright install chromium
```

- PHP 8.3 dicari otomatis di `D:\laragon\bin\php`. Kalau `composer` tidak dikenali, jalankan lewat terminal Laragon.
- Kalau npm menolak install script `embedded-postgres`, ikuti perintah `npm approve-scripts` yang ditampilkannya, lalu ulangi `npm install`.

## 2. Terminal 1: nyalakan aplikasi (biarkan terbuka)

```bat
cd /d D:\Project\SIKOS\testing
npm run server
```

Tunggu sampai muncul `Environment pengujian SIKOS siap`.

## 3. Terminal 2: jalankan tes

```bat
cd /d D:\Project\SIKOS\testing
npm run test:unit
npm run test:sit
npm run report:sit
npm run test:e2e
npm run report:e2e
npm run test:perf
npm run test:perf:stress
```

- `npm run test:e2e:headed` menampilkan browser saat tes berjalan (bagus untuk demo presentasi).
- Tutup laporan Playwright dengan `Ctrl + C` sebelum lanjut.
- JMeter dicari otomatis di PATH atau di `%USERPROFILE%\apache-jmeter-5.6.3`.
- Dashboard JMeter: `start reports\perf-load\index.html` dan `start reports\perf-stress\index.html`.

Hasil fungsional yang seharusnya muncul:

| Suite | Total | Lulus | Gagal |
|---|---|---|---|
| Unit | 78 | 71 | 7 |
| SIT | 15 | 12 | 3 |
| E2E | 20 | 16 | 4 |

Tes yang gagal memang menemukan bug di SIKOS, bukan salah tesnya. Kalau jumlahnya berbeda, simpan output-nya.

## 4. SonarQube Cloud

1. Commit `.sonarcloud.properties` ke branch utama repo SIKOS di GitHub (letaknya di folder paling luar).
2. Buka https://sonarcloud.io, pilih **GitHub**, lalu login.
3. Pilih **Analyze new project**, pilih organisasi `refflabs` dan repositori `SIKOS`, lalu klik **Set up**.
4. Tunggu Automatic Analysis selesai, lalu buka **Summary**, **Issues**, dan **Security Hotspots**.
