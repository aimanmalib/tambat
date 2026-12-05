# PELAN idea #5568 — satu cubaan semula pada semakan langsung deploy Tambat

## Matlamat (bahasa pemilik)
Deploy Tambat tidak lagi diundur kerana satu ralat persekitaran Chromium (`net::ERR_NETWORK_CHANGED`, Docker hos menukar antara muka
semasa muat turun PDF) bila kod sebenarnya betul. Satu cubaan semula sahaja; ujian yang lulus pada cubaan kedua mesti nampak "flaky"
dalam log deploy; penegasan tidak dilonggarkan; gagal dua kali tetap mengundur.

## Skop / bukan skop
- Skop: `deploy/deploy.sh` (`browser_check`), `tests/deploy-script.test.ts`, ADR `docs/decisions/0030-*.md`, semakan laman bercorak sama.
- Bukan skop: `ujian-pelayar.sh` (terlalu luas), `playwright.config.ts` (`retries` CI kekal), mana-mana penegasan e2e, laman lain
  (hanya DIREKOD dalam ADR; sampan sudah `--retries=2`, tuai sudah `retries: live ? 1 : 0`).

## Rujukan
**Tiada yang sesuai** — pindaan kecil (< 6 potongan), dikecualikan; corak diambil dari repo sendiri: `~/sampan/deploy/deploy.sh:40`
(`--retries=2`). Playwright `--retries` = https://playwright.dev/docs/test-retries (dokumen rasmi).

## ⭐ MULA DI SINI — keadaan
R1 SIAP 5 Dis 2026: `deploy/deploy.sh` `browser_check` kini `npx playwright test --retries=1 --reporter=line`; dua kes baharu dalam
`tests/deploy-script.test.ts` (tepat satu `--retries=1`; tiada `|| true` dalam `browser_check`; gagal → `exec "$SELF" --rollback`).
Sabotaj diukur: buang bendera / `--retries=2` / `|| true` → masing-masing 1 merah. **Seterusnya: R2** (bukti "flaky" di hos, folder
sementara di luar repo). Fakta perancang: `playwright.config.ts` `retries: CI ? 1 : 0`, deploy tidak menetapkan `CI`; laman bercorak
sama jamin/sampan-kirim tiada cubaan semula, tuai `live ? 1 : 0`, sampan `--retries=2`. Keputusan → `docs/decisions/` (0030).

## Kemajuan
| # | Potongan | Siapa | Bukti untuk SIAP | Status |
|---|---|---|---|---|
| R1 | Tambah `--retries=1` pada `npx playwright test` dalam `browser_check` (kekal `--reporter=line`); tambah kes dalam `tests/deploy-script.test.ts`: baris `playwright test` ada `--retries=1`, tiada `--retries=` lain, dan `browser_check` masih dipanggil dengan `undo` bila gagal (tiada `|| true`). Sabotaj: buang bendera → ujian merah. | agen | vitest sasaran `tests/deploy-script.test.ts` hijau; merah bila bendera dibuang; `bash -n deploy/deploy.sh` | ✅ 5 Dis |
| R2 | [hos] Buktikan "flaky" kelihatan: dalam folder sementara, spec Playwright kecil yang gagal cubaan pertama dan lulus kedua, jalankan `ujian-pelayar.sh npx playwright test --retries=1 --reporter=line`; tangkap baris ringkasan (`1 flaky`). Kalau `line` tidak mencetaknya jelas → tukar kepada `--reporter=line,list` dalam R1 dan ulang. Spec yang gagal dua kali → rc≠0. Tiada deploy sebenar. | agen | keluaran mentah menunjukkan "flaky" + rc 0 dan rc≠0 kes dua kali gagal, dilampirkan dalam ADR | ⬜ |
| R3 | ADR `docs/decisions/0030-live-check-one-retry.md` (EN, pendek: masalah, bukti 3 Dis, keputusan satu cubaan, bukan skop, laman bercorak sama jamin/sampan-kirim belum ada bendera + sampan/tuai sudah, undur = buang bendera). Kemas `NEXT.md` satu baris bila perlu. | agen | fail ada; `npm test` sasaran docs hijau; tiada laluan rumah/nama alat rumah dalam teks | ⬜ |

Perlu pemilik: tiada. Lalai: laman jamin dan sampan-kirim TIDAK diubah dalam projek ini (repo lain); direkod dalam ADR.

## Keputusan perancang
- KP1 satu cubaan (bukan 2 seperti Sampan): ralat veth sekejap; dua kegagalan tetap undur.
- KP2 bendera dalam `deploy.sh`, bukan `BROWSER_CMD`/`ujian-pelayar.sh`.
- KP3 deploy sebenar tidak dijalankan projek ini; bendera aktif pada deploy Tambat seterusnya.
