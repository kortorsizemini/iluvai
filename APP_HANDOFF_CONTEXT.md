# AI Chat Character Hub — App Handoff Context

เอกสารชุดนี้สรุปครบทุกอย่างที่จำเป็นสำหรับนำข้อมูลและ API ของทั้ง 3 แพลตฟอร์มแชทบอท AI ภาษาไทย (`khuiai.com/th`, `rubii.ai/th`, `dokichat.club/th`) ไปสร้างแอปต่อได้ทันที โดยไม่ต้องไล่สำรวจเว็บหรือแกะ API ใหม่

---

## 1. ภาพรวมข้อมูลปัจจุบัน (Dataset Inventory)

ข้อมูลดิบทั้งหมดเก็บอยู่ที่ `d:\Test\ai-chat-scraper\data\` ในรูปแบบ UTF-8 **JSONL** (1 บรรทัด = 1 JSON object)

| แพลตฟอร์ม | ไฟล์ข้อมูลหลัก | จำนวนรายการล่าสุด | ขนาดไฟล์ | สถานะ | ไฟล์ metadata เสริม |
|---|---|---:|---:|---|---|
| **Khui AI** | `d:\Test\ai-chat-scraper\data\khuiai\characters.jsonl` | **70,823** (lines, `70,064` unique) | **895.30 MB** | **เสร็จสมบูรณ์** (`completed: true`, `702` หน้า) | `featured.json`, `random_today.json`, `marketing_assets.json`, `state.json` |
| **Rubii AI** | `d:\Test\ai-chat-scraper\data\rubii\moments.jsonl` | **13,596** (lines, `13,595` unique) | **23.26 MB** | **เสร็จสมบูรณ์** (`completed: true`, `680` หน้า) | `tags.json` (245 แท็ก / 7 หมวด), `mainpage_tags.json`, `state.json` |
| **Dokichat** | `d:\Test\ai-chat-scraper\data\dokichat\roles.jsonl` | **29,635** (lines, `29,599` unique) | **103.43 MB** | **เสร็จสมบูรณ์** (`completed: true`, `14/14` แท็บ, `1,749` หน้า) | `tabs.json` (14 แท็บ), `tag_catalog.json`, `state.json` |

รวมทั้งหมด: **114,054 บรรทัด (`113,258` unique, ~1,022.0 MB ดิบ)** — ดึงครบ 100% ทั้ง 3 แพลตฟอร์มแล้ว

> **คำเตือนสำคัญ**: ห้ามใช้ `fs.readFileSync` หรือโหลด `characters.jsonl` (840 MB) เข้า RAM ฝั่งเบราว์เซอร์/มือถือโดยตรง ต้องอ่านแบบ streaming (`readline`) และแปลงลง SQLite + FTS5 / DuckDB / Meilisearch หรือสร้าง index แบบตัดฟิลด์หนักออกก่อน

---

## 2. ไฟล์พร้อมใช้ในชุด Handoff

```text
d:\Test\ai-chat-scraper\
├── APP_HANDOFF_CONTEXT.md            # เอกสาร context ฉบับนี้ (แนบ/แปะในโปรเจกต์ใหม่ได้ทันที)
├── handoff\
│   ├── types.ts                      # TypeScript types + UnifiedCharacter + normalizers (zero-dep, รันได้ตรงบน Node 22+/26+)
│   └── sample_data.json              # ตัวอย่างข้อมูลจริงทั้ง raw & normalized + metadata + live stats
├── scripts\
│   ├── build_handoff_sample.mjs      # สคริปต์สร้าง handoff/sample_data.json ใหม่จาก data จริง
│   ├── pack_data.mjs                 # บีบอัด + แบ่งไฟล์ JSONL เป็น shards <= 45 MB (.jsonl.gz)
│   └── unpack_data.mjs               # ตรวจ SHA-256 (--verify) และแตกไฟล์กลับเป็น data/**/*.jsonl
├── data_packed\                      # ไฟล์ข้อมูลบีบอัดพร้อมขึ้น GitHub + manifest.json (SHA-256)
├── run.mjs                           # ตัวรัน scraper หลัก (รองรับ resume อัตโนมัติ)
├── src\
│   ├── common.mjs                    # retry, exponential backoff, atomic state, JSONL helpers
│   ├── khuiai.mjs                    # Khui AI crawler
│   ├── rubii.mjs                     # Rubii AI crawler (+ --enrich)
│   └── dokichat.mjs                  # Dokichat crawler (+ guest session + --enrich)
└── data\                             # ข้อมูลดิบ JSONL, metadata JSON, และ state.json ของทั้ง 3 เว็บ
```

---

## 3. Live API Reference (ยืนยันแล้ว ไม่ต้องล็อกอินสำหรับข้อมูลสาธารณะ)

### 3.1 Khui AI (`https://www.khuiai.com/th`)
- **Base API**: `https://be.khuiai.com/api/v1` (Elysia REST JSON, ไม่ติด Cloudflare/CAPTCHA)
- **Required/Recommended Headers**:
  ```http
  Origin: https://www.khuiai.com
  Referer: https://www.khuiai.com/th
  Accept: application/json
  ```
- **Endpoints สาธารณะ**:
  - รายการ/ค้นหาตัวละคร: `GET /characters?page={p}&limit=100&locale=th&baseLanguage=th`
    - Server จำกัด `limit <= 100`
    - พารามิเตอร์เสริม: `q` (ค้นหา), `tags`, `excludeTags`, `sort`, `view=card` (ลดขนาด payload)
    - **ข้อควรรู้**: ไม่ใส่ `view=card` จะได้ฟิลด์เต็ม (`bio`, `greeting`, `roles`, `situations`, `startingScenes`, `supportCharacters`, `loreBooks`)
    - เงื่อนไขจบ: `data.length === 0 || hasMore === false`
  - ตัวละครแนะนำหน้าแรก: `GET /characters/featured-nonlogin?locale=th`
  - สุ่มประจำวัน: `GET /characters/random-today?locale=th&limit=60`
  - ข้อมูลย่อรายตัว: `GET /characters/{_id}` (คืนเฉพาะฟิลด์พื้นฐาน — ถ้าต้องการฟิลด์เต็มให้ใช้ `/characters`)
  - ครีเอเตอร์ (~91,503 ราย): `GET /creators?page={p}&limit=100`
  - ฟีดสาธารณะของตัวละคร: `GET /feeds/character/{_id}`
  - แบนเนอร์หน้าเว็บ: `GET https://www.khuiai.com/api/marketing-assets/active?locale=th`
- **Web Deep-Link (ยืนยัน HTTP 200)**:
  - `https://www.khuiai.com/th/character/{_id}`
- **Auth Boundary**: ประวัติแชท, การส่งข้อความ, `/characters/my-characters`, และ system prompt ที่ซ่อนไว้ ต้องใช้ Firebase Auth token

### 3.2 Rubii AI (`https://rubii.ai/th`)
- **Base API**: `https://rubii.ai/api` (JSON, ไม่ติด Cloudflare challenge/CAPTCHA)
- **Required/Recommended Headers**:
  ```http
  Accept: application/json
  Accept-Language: th
  Origin: https://rubii.ai
  Referer: https://rubii.ai/th/explore
  ```
- **Endpoints สาธารณะ**:
  - รายการ moment (cursor-paginated): `GET /v2/moment/recommend?limit=20&strategy=newest&rec_version=2&cursor={next_cursor}`
    - Server บังคับ **`8 <= limit <= 20`** (นอกช่วงคืน HTTP 422)
    - Response: `{ code: 200, data: { moments: [...], has_more: bool, next_cursor: string } }`
  - ค้นหา: `GET /v2/moment/search?query={q}&limit=20`
  - รายละเอียด moment เต็ม: `GET /v2/moment/{_id}` (ได้ `opening`, `setting`, `display_config`, `user_bio`, `character`)
  - รายละเอียดตัวละครเต็ม: `GET /v2/character/{character_id}` (ได้ `setting`, `sample_conversations`, `knowledges`, `description`)
  - แท็กทั้งหมด: `GET /v2/tag/home?num=300` (245 แท็ก / 7 หมวด) และ `GET /tag/mainpage`
- **CDN Image URL Rules (ยืนยัน HTTP 200)**:
  - รูปเต็ม: `https://cdn.rubii.ai{s3_key}` (เช่น `cover.s3_key`, `avatar.s3_key`)
  - รูปย่อผ่าน Cloudflare Image Resizing:
    `https://cdn.rubii.ai/cdn-cgi/image/width={w},height={h},fit=cover,quality=80,format=auto{s3_key}`
- **Web Deep-Link**:
  - `https://rubii.ai/th/character/{character_id}` (ยืนยัน HTTP 200 — redirect ไป URL canonical ของตัวละคร)
  - หมายเหตุ: `/th/moment/{_id}` คืน **HTTP 404** ห้ามใช้ลิงก์นี้
- **Auth Boundary**: แชทจริง, รายการส่วนตัว, และการสร้าง/แก้ไขตัวละครต้องใช้บัญชีผู้ใช้

### 3.3 Dokichat (`https://www.dokichat.club/th`)
- **Base API**: `https://api.dokichat.club` (JSON, ไม่ติด Cloudflare/CAPTCHA)
- **Required Headers (ทุก request)**:
  ```http
  Accept: application/json
  Content-Type: application/json
  Platform: web-app
  App-Version: 1.3.28
  App-Language: th
  Origin: https://www.dokichat.club
  Referer: https://www.dokichat.club/th
  Cookie: __Host-doki_guest_session=...
  ```
- **Guest Session Flow (จำเป็นต้องทำก่อนเรียก list/detail)**:
  1. `POST https://api.dokichat.club/api/go/user/guest-session` (body: `{}`)
  2. เก็บ cookie `__Host-doki_guest_session=...` จาก `Set-Cookie` header
  3. ส่งแนบไปใน `Cookie` header ทุกครั้ง และรีเฟรชอัตโนมัติถ้าเจอ HTTP `401` หรือ JSON `code === 401`
- **Endpoints สาธารณะ**:
  - รายการแท็บ (14 แท็บ): `GET /api/app/role/getRecommendTab`
  - รายการแท็กทั้งหมด: `GET /api/go/role/tag_catalog` *(ต้องเป็น `GET` เท่านั้น `POST` จะได้ 404)*
  - รายการตัวละครตามแท็บ: `POST /api/app/role/getRecommendRoleList`
    - Body: `{ "tab_id": "latest", "page": 1, "page_size": 20 }` *(server จำกัด `pageSize <= 20`)*
    - Response: `{ code: 0, message: "ok", data: { items: [...], page, pageSize, total } }`
    - รายการ 14 แท็บ: `recommend`, `hottest`, `trending`, `latest`, `bl`, `gl`, `engineer`, `enemies`, `romance`, `school`, `fantasy`, `daily`, `drama`, `period`
  - ค้นหา: `POST /api/go/search/role_search` (body ต้องมีคำค้น ไม่งั้นคืน `{ code: 400, message: "no search content" }`)
  - รายละเอียดเต็มรายตัว: `POST /api/go/role/get_role_info`
    - Body: **`{ "roleId": "{id}" }`** *(ต้องใช้ camelCase `roleId` เท่านั้น ใช้ `role_id` จะ error)*
- **Rate Limit Pitfall (สำคัญมาก)**:
  - Dokichat ส่ง **`code: 429` อยู่ใน HTTP 200** (หรือ HTTP 429 จริง) เมื่อยิงถี่เกินไป
  - ต้องยิงแบบ **sequential (concurrency 1)** หน่วงเวลาอย่างน้อย `450ms` และทำ exponential backoff (เริ่ม `3000ms` สูงสุด `30000ms`)
- **Web Deep-Link (ยืนยัน HTTP 200)**:
  - `https://www.dokichat.club/th/role/{id}`

---

## 4. โครงสร้างข้อมูลดิบ & Mapping เข้า `UnifiedCharacter`

TypeScript interfaces และฟังก์ชันแปลงข้อมูลทั้งหมดพร้อมใช้อยู่ใน [types.ts](file:///d:/Test/ai-chat-scraper/handoff/types.ts) (`normalizeKhuiai`, `normalizeRubii`, `normalizeDokichat`, `buildRubiiImageUrl`, `buildWebUrl`, `parseCompactNumber`)

| `UnifiedCharacter` | Khui AI | Rubii AI | Dokichat |
|---|---|---|---|
| `uid` | `khuiai:${_id}` | `rubii:${_id}` | `dokichat:${id}` |
| `id` | `_id` | `_id` (moment) | `id` |
| `characterId` | `_id` | `character_id` | `id` |
| `name` | `name` | `name` | `role_name` |
| `title` | `name` | `title` | `role_name` |
| `tagline` | `tagline` | `description` | `introduction` |
| `bio` | `bio` | `description` | `back_story` + `\n\n` + `public_info` |
| `greeting` | `greeting` | `opening` *(ต้องรัน `--enrich`)* | `greeting` |
| `coverUrl` | `image` | `https://cdn.rubii.ai` + `cover.s3_key` | `role_avatar_full` |
| `avatarUrl` | `image` | `https://cdn.rubii.ai` + `avatar.s3_key` | `role_avatar_full` |
| `tags` | `tagList[]` | `tags[]` | `tag[]` |
| `rating` | `isSafe` (`0/1`→`pg`, `>=2`→`mature`) | `rate` (`"PG"`, `"R18"`, …) | `unknown` |
| `chatCount` | `chatCount` (number) | `chat` (number) | `0` |
| `messageCount` | `messageCount` (number) | `0` | `parseCompactNumber(total_messages_string)` |
| `likeCount` | `likeCount` (number) | `like` (number) | `parseCompactNumber(like_num)` |
| `webUrl` | `/th/character/${_id}` | `/th/character/${character_id}` | `/th/role/${id}` |
| `extras` | `initialRelationship`, `roles`, `situations`, `startingScenes`, `supportCharacters`, `defaultMusic`, `greetingImage`, `isLoreBookLocked` | `tagsCanonical`, `coverMeta`, `focal`, `setting`, `userBio` | `age`, `occupation`, `voiceId`, `voiceUrl`, `showRecommend`, `rawLikeString`, `rawMessagesString` |

### Quirks ที่ต้องระวังเวลาทำ UI
1. **Rubii รูปภาพ**: ไม่มี full URL ใน `cover`/`avatar` ต้องเติม `https://cdn.rubii.ai` หน้า `s3_key` เสมอ (มี `metadata.focal` ใช้ทำ smart-crop ใบหน้าได้)
2. **Dokichat ตัวเลข**: `like_num` และ `total_messages_string` เป็น **string** เช่น `"0"`, `"1.2K"` — ใช้ `parseCompactNumber()` ใน `types.ts` แปลงก่อน sort/filter
3. **Khui AI `{{user}}` และ Markdown**: `tagline`, `greeting`, `bio` มี placeholder `{{user}}` และ syntax Markdown / code block (คำเตือน TW) ควรแทนค่า `{{user}}` และ render Markdown ในหน้ารายละเอียด
4. **Khui AI ขนาดไฟล์ใหญ่**: แต่ละรายการมีฟิลด์ `bio`, `greeting`, `loreBooks`, `startingScenes` ยาวมาก ตอนสร้าง list/search view ให้ดึงเฉพาะฟิลด์การ์ด (`uid`, `name`, `tagline`, `coverUrl`, `tags`, `chatCount`, `likeCount`, `rating`, `source`) แล้วค่อยโหลด `bio`/`greeting`/`extras` ตอนเปิดหน้า detail

---

## 5. แนวทางสถาปัตยกรรมสำหรับเอาไปทำแอปต่อ

### แนวทาง A: Offline / Indexed Catalog (เร็วสุด, ค้นหาข้าม 3 เว็บได้ทันที)
1. เขียนสคริปต์ stream-ingest JSONL ทั้ง 3 ไฟล์ลง **SQLite + FTS5** (ตาราง `characters` เก็บการ์ด + `characters_fts` สำหรับค้นหาภาษาไทย/อังกฤษ + `characters_detail` เก็บ `bio`/`greeting`/`extras`)
2. ฝั่ง API/Backend (Node/Hono/Express หรือ Expo SQLite) เปิด endpoint `/characters?q=&source=&tag=&rating=&sort=&page=`
3. ข้อดี: ค้นหาและกรอง 100,000+ ตัวละครข้ามทั้ง 3 แพลตฟอร์มได้ในระดับมิลลิวินาที ไม่ติด rate limit (`429`) ของ Dokichat

### แนวทาง B: Live Multi-Source Adapter (ข้อมูลสดแบบเรียลไทม์)
- ทำ service adapter แยกไฟล์ต่อแหล่ง (`khuiai.ts`, `rubii.ts`, `dokichat.ts`) แล้วคืนผลผ่าน `normalize*()` ใน `handoff/types.ts` ให้เป็น `UnifiedCharacter[]`
- **ข้อจำกัด CORS/Cookie**: ถ้าทำเป็น **Web App (Next.js/Vite)** จะเรียก `api.dokichat.club` ตรงจากเบราว์เซอร์ไม่ได้เพราะต้องส่ง cookie `__Host-doki_guest_session` — ให้สร้าง thin BFF/API route proxy ฝั่ง server ส่วน **Mobile App / Electron / Tauri** ยิงตรงได้

### แนวทาง C: การต่อยอดระบบแชท
- การแชทจริงบนเซิร์ฟเวอร์ของทั้ง 3 เว็บต้องใช้ user token ของเว็บนั้น ๆ (ดึง/ยิงแบบไม่ล็อกอินไม่ได้)
- ทางเลือกที่ใช้งานได้จริงทันที:
  1. **Discovery / Bookmark / Aggregator Hub**: รวมค้นหา คัดแท็ก เก็บบุ๊กมาร์ก ดูรายละเอียดตัวละคร แล้วกดเปิด `webUrl` เพื่อไปคุยต่อบนเว็บต้นทาง
  2. **Local AI Chat / Roleplay Engine**: นำการ์ดตัวละครที่ได้ (`name`, `bio`/`back_story`, `greeting`, `startingScenes`, `supportCharacters`, `tags`) ไปเป็น system prompt / SillyTavern-style card คุยกับ LLM API ของคุณเอง (OpenAI-compatible / Gemini / Ollama)

---

## 6. คำสั่งที่จำเป็น (PowerShell)

```powershell
# 1. ดึง Khui AI ต่อจากหน้า 607 ให้ครบ (ลด concurrency เหลือ 2 กัน 500/429)
node d:\Test\ai-chat-scraper\run.mjs --site=khuiai --concurrency-khuiai=2

# 2. รัน resume ทั้งหมด (ถ้า task ปัจจุบันหยุดกลางคัน)
node d:\Test\ai-chat-scraper\run.mjs --site=all --concurrency-khuiai=2 --delay-rubii=150 --delay-dokichat=450

# 3. ดึงรายละเอียดลึกเพิ่มเติม (Rubii opening/setting/character + Dokichat get_role_info)
node d:\Test\ai-chat-scraper\run.mjs --site=rubii,dokichat --enrich

# 4. ดึงรายชื่อครีเอเตอร์ของ Khui AI (~91,503 รายการ)
node d:\Test\ai-chat-scraper\run.mjs --site=khuiai --include-creators

# 5. สร้าง handoff/sample_data.json ใหม่พร้อมอัปเดตตัวเลขล่าสุด
node d:\Test\ai-chat-scraper\scripts\build_handoff_sample.mjs
```

---

## 7. Copy-Paste Prompt สำหรับเปิดแชท/โปรเจกต์ใหม่

คัดลอกบล็อกด้านล่างไปวางในแชทใหม่เพื่อเริ่มสร้างแอปต่อได้ทันที:

```text
ฉันมีชุดข้อมูลและเอกสาร Handoff สำหรับสร้างแอปที่รวมตัวละคร AI Chat ภาษาไทยจาก 3 แพลตฟอร์ม (Khui AI, Rubii AI, Dokichat) อยู่ที่ d:\Test\ai-chat-scraper\

ไฟล์อ้างอิงหลัก:
1. d:\Test\ai-chat-scraper\APP_HANDOFF_CONTEXT.md — สเปก API จริง, ข้อจำกัด, โครงสร้างข้อมูล และแนวทางสถาปัตยกรรม
2. d:\Test\ai-chat-scraper\handoff\types.ts — TypeScript types, UnifiedCharacter และฟังก์ชัน normalize ทั้ง 3 แหล่ง
3. d:\Test\ai-chat-scraper\handoff\sample_data.json — ตัวอย่างข้อมูลจริง + metadata แท็ก/แท็บ + สถิติชุดข้อมูล

ข้อมูลดิบ JSONL (อ่านแบบ streaming เท่านั้น ห้าม readFileSync):
- d:\Test\ai-chat-scraper\data\khuiai\characters.jsonl (~61k+ records, ~840 MB)
- d:\Test\ai-chat-scraper\data\rubii\moments.jsonl (13,595 unique, completed, ~23 MB)
- d:\Test\ai-chat-scraper\data\dokichat\roles.jsonl (~24k+ records, ~100 MB)

ช่วยอ่าน 3 ไฟล์อ้างอิงหลักก่อน แล้วออกแบบ/สร้างแอป: [ระบุชนิดแอป เช่น Web Next.js / React Native Expo / Electron + ฟีเจอร์ที่ต้องการ เช่น Search/Filter ข้าม 3 เว็บ, Bookmark, Detail Viewer, หรือ Local LLM Chat]
```
