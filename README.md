# iluvai — Thai AI Chat Character Scraper & Dataset

เครื่องมือดึงข้อมูลสาธารณะ, ชุดข้อมูลแบบบีบอัด (`.jsonl.gz` แบ่งชิ้นไม่เกิน 45 MB), และเอกสาร Handoff สำหรับนำไปสร้างแอปต่อจาก 3 แพลตฟอร์มแชทบอท AI ภาษาไทย:

- **Khui AI** (`https://www.khuiai.com/th`)
- **Rubii AI** (`https://rubii.ai/th`)
- **Dokichat** (`https://www.dokichat.club/th`)

## ชุดข้อมูลใน Repository (`data_packed/`)

| แพลตฟอร์ม | จำนวนรายการ | สถานะการดึง | ไฟล์ต้นทางหลังแตกไฟล์ |
|---|---:|---|---|
| **Khui AI** | 70,823 (`70,064` unique) | เสร็จสมบูรณ์ (`702` หน้า) | `data/khuiai/characters.jsonl` |
| **Rubii AI** | 13,596 (`13,595` unique) | เสร็จสมบูรณ์ (`680` หน้า) | `data/rubii/moments.jsonl` |
| **Dokichat** | 29,635 (`29,599` unique) | เสร็จสมบูรณ์ (`14/14` แท็บ, `1,749` หน้า) | `data/dokichat/roles.jsonl` |

รายละเอียดขนาดไฟล์และ SHA-256 ของทุก shard อยู่ใน `data_packed/manifest.json`

## ไฟล์สำคัญ

- `APP_HANDOFF_CONTEXT.md` — คู่มือหลักฉบับเดียวจบ (Live API reference, schema mapping, ข้อจำกัด, แนวทางสถาปัตยกรรม, copy-paste prompt)
- `handoff/types.ts` — TypeScript types, `UnifiedCharacter`, และฟังก์ชัน normalize ทั้ง 3 แหล่ง (zero-dependency)
- `handoff/sample_data.json` — ตัวอย่างข้อมูลจริงทั้ง raw/normalized + metadata แท็ก/แท็บ
- `run.mjs` / `src/*.mjs` — ตัวดึงข้อมูลแบบ resumable (zero-dependency, Node 22+/26+)
- `scripts/pack_data.mjs` — บีบอัด + แบ่งไฟล์ `data/**/*.jsonl` เป็น `data_packed/**/*.jsonl.gz`
- `scripts/unpack_data.mjs` — ตรวจสอบ SHA-256 / แตกไฟล์กลับเป็น `data/**/*.jsonl`

## วิธีแตกไฟล์ข้อมูลหลัง Clone

```bash
node scripts/unpack_data.mjs
```

ตรวจสอบความสมบูรณ์ของทุก shard โดยไม่เขียนทับไฟล์:

```bash
node scripts/unpack_data.mjs --verify
```

บังคับเขียนทับไฟล์เดิม:

```bash
node scripts/unpack_data.mjs --force
```

## คำสั่งรัน Scraper / Resume

```bash
# ดึง Khui AI ต่อจากหน้า 607 ให้ครบ
node run.mjs --site=khuiai --concurrency-khuiai=2

# รันทั้งหมด (resume อัตโนมัติ)
node run.mjs --site=all --concurrency-khuiai=2 --delay-rubii=150 --delay-dokichat=450

# ดึงรายละเอียดลึกเพิ่มเติม (Rubii opening/setting/character + Dokichat get_role_info)
node run.mjs --site=rubii,dokichat --enrich

# อัปเดต handoff/sample_data.json และบีบอัด shard ใหม่
node scripts/build_handoff_sample.mjs
node scripts/pack_data.mjs
```
