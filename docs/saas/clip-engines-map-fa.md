# نقشهٔ موتورهای کلیپ‌ساز: HyperFrames، فوتیج و صدای خودی

وضعیت: **طرح؛ فاز 1 (spike)، فاز 2 (فوتیج و آپلود)، فاز 3 (صدا‌ها، به‌شکل ابزار بک‌آفیس) و فاز 4 (HyperFrames با قالب‌ها) ساخته شده‌اند**. با نسخهٔ ۰.۴۰.۵۱ فاز 2 در برنامه است و پشت اهرم‌های `clipTools.footage` و `clipTools.uploads` (پیش‌فرض خاموش) کار می‌کند. با نسخهٔ ۰.۴۰.۵۲ حالت «افکت‌دار» پشت `clipTools.hyperframes` آمده است؛ جزئیات در بخش «حالت افکت‌دار» سند [clip-wizard-fa.md](./clip-wizard-fa.md). با نسخهٔ ۰.۴۰.۵۳ ابزار «صداها» در پنل بک‌آفیس و فیلتر صدا در ویزارد آمده است (پشت `clipTools.studioVoices`، پیش‌فرض خاموش)؛ راهنمای مالک در [studio-voices-fa.md](./studio-voices-fa.md). این سند تصمیم‌های مالک (23 پاسخ)، معماری، فازها و معیار پذیرش هر فاز را می‌گوید. هر بخش که تأیید نشده، با «تأیید نشده» علامت خورده است.

سندهای هم‌خانواده: [clip-builder-fa.md](./clip-builder-fa.md) و [clip-wizard-fa.md](./clip-wizard-fa.md).

## هدف‌ها

1. کاربر بتواند بدون هیچ فوتیج و فقط با متن، **ویدیوی حرکتی** بگیرد که پیام متن را برساند (تایپوگرافی متحرک، نمودار، نقشه، مرحله‌ها، مفهوم‌نما). موتور: HyperFrames.
2. هر صحنه چند فوتیج پیشنهادی از چند منبع داشته باشد و کاربر یکی را انتخاب کند.
3. کاربر بتواند ویدیو یا عکس خودش را تا 200 مگابایت و 3 دقیقه بالا ببرد.
4. ده صدای فارسی انتخاب‌شده (صداهای خود مالک) با فیلتر جنسیت، لحن و سن و نمونهٔ صوتی کوتاه.
5. حالت‌های ساخت با **نام کارکردی** نشان داده شوند و نام موتور (Remotion، HyperFrames) هرگز به کاربر نشان داده نشود.

## غیرهدف‌ها

- MoneyPrinterTurbo استفاده نمی‌شود (پاسخ 17).
- مدل لوکال در ویزارد نیست: `packages/api/src/clip/wizard/models.ts` همچنان `privacy: 'local'` را کنار می‌گذارد (پاسخ 15).
- ساخت تصویر یا ویدیو با هوش مصنوعی در این طرح نیست.
- یوتیوب و منابع دانلود از سایت‌های ویدیویی در این طرح نیست.
- کلون صدا توسط کاربر سایت نیست. فقط مالک صدا می‌سازد و رضایت‌نامه‌ای از کاربر گرفته نمی‌شود (پاسخ 12).
- خود HyperFrames Studio و حساب HeyGen استفاده نمی‌شود؛ فقط هستهٔ متن‌باز رندر.
- تغییر `renderConcurrency` در Remotion (پاسخ 20).

## تصمیم‌ها (پاسخ‌های مالک)

| # | موضوع | تصمیم |
| --- | --- | --- |
| 1 | موتورها | Remotion و HyperFrames (گزینهٔ ب) |
| 2 | رابط حالت‌ها | کارت‌هایی با نام کارکردی (استوری‌بورد، افکت‌دار، سریع)، نام موتور پنهان، زیر هر کارت توضیح کوتاه مدل |
| 3 | عرضهٔ HyperFrames | از روز اول برای همه روشن، ولی با کلید در yaml (`clipTools.hyperframes.enabled`) طبق AGENTS.md |
| 4 | منبع فوتیج | استوک و آپلود کاربر |
| 5 | انتخاب فوتیج | برای هر صحنه چند نامزد از چند منبع و کاربر یکی را برمی‌گزیند |
| 6 | کلید منابع | فقط `UNSPLASH_ACCESS_KEY` در دسترس است. Pexels و Pixabay بسته است؛ منابع بدون کلید در همین سند بررسی شده‌اند |
| 7 | آپلود | تا 200 مگابایت و 3 دقیقه؛ سقف 55 و 80 مگابایت فعلی با استریم و ارجاع به فایل دور زده می‌شود (نه base64) |
| 8 | HyperFrames | تمام قالب‌ها و قابلیت‌های مخزن و سایتش، هر کدام با `needsFootage`؛ بدون فوتیج هم باید ویدیوی حرکتی بدهد |
| 9 | قالب‌های نیازمند فوتیج | بعداً (فاز 5): کپشن متحرک روی ویدیوی کاربر |
| 10 | فارسی/RTL | اول یک spike (فاز 1) |
| 11 | صداها | هر دو مسیر: ElevenLabs و خودمیزبان؛ مالک فایل صدا می‌دهد و این سند راهنمای گام‌به‌گام است؛ با آزمون شنیداری انتخاب A یا B برای هر صدا |
| 12 | رضایت کاربر | لازم نیست (صداها مال خودمان و استودیو داریم) |
| 13 | فیلتر صدا | جنسیت و لحن و سن، با نمونهٔ صوتی کوتاه |
| 14 | `ownVoice.ts` | می‌ماند |
| 15 | مدل لوکال در ویزارد | نه |
| 16 | - | بدون پاسخ |
| 17 | MoneyPrinterTurbo | استفاده نمی‌شود |
| 18 | - | بدون پاسخ |
| 19 | قیمت | HyperFrames هم‌قیمت Remotion |
| 20 | همزمانی | `renderConcurrency` بدون تغییر؛ HyperFrames کانتینر و سقف‌های خودش را دارد |
| 21 | ترتیب فازها | 1 spike فارسی (HyperFrames و صدا)، 2 انتخاب فوتیج و آپلود، 3 ده صدا، 4 HyperFrames با قالب‌ها، 5 بقیه |
| 22 | قالب کار | اول سند در `docs/saas`، بعد طرح فازبندی‌شده |
| 23 | نسخه‌گذاری | VERSION و CHANGELOG؛ این تحویل 0.40.49 |

## وضعیت فعلی (خوانده‌شده از مخزن)

| بخش | مسیر | نکته |
| --- | --- | --- |
| ویزارد | `client/src/components/ClipWizard/`، `packages/api/src/clip/wizard/` | مرحله‌ها: topic، settings، storyboard، preview، render |
| ثبت کار و صحنه | `packages/api/src/clip/jobs.ts`، `packages/api/src/clip/scene.ts` | قرارداد کارگر باید با `scene.ts` هم‌گام بماند (`packages/api/src/clip/themeDrift.spec.ts`) |
| استوک | `packages/api/src/clip/stock.ts`، `packages/api/src/clip/wizard/stockSearch.ts` | `pexels`، `unsplash`، `pixabay`، `openverse`؛ جست‌وجوی عکس و ویدیو برای هر صحنه |
| تصویر صحنه | `packages/api/src/clip/images.ts`، `packages/api/src/clip/wizard/sceneImage.ts` | |
| صداها | `packages/api/src/clip/voices.ts`، `packages/api/src/clip/tones.ts`، `packages/api/src/clip/tts/` | ارائه‌دهنده‌ها: `edge` و `openrouter` (ElevenLabs از راه OpenRouter) |
| صدای خود کاربر | `packages/api/src/clip/wizard/ownVoice.ts` | `ownVoice.maxUploadMb: 2`، `maxSeconds: 90` در `config/librechat.saas.yaml` |
| شمای پیکربندی | `packages/data-provider/src/clip.ts` | `clipVoiceSchema`، `clipToolsSchema` |
| کارگر رندر | `deploy/remotion/src/server.mjs`، `deploy/remotion/src/storyboard.mjs`، `deploy/remotion/src/tts.mjs` | Remotion 4.0.544؛ `REMOTION_BODY_LIMIT_MB` پیش‌فرض 80 (بیشینه 200)، `REMOTION_MAX_CONCURRENT` پیش‌فرض 1 و بیشینه 4 در کد، 2 در `docker-compose.yml`، `REMOTION_MAX_QUEUE` پیش‌فرض 10 |
| compose | `docker-compose.yml` سرویس `remotion` | `cpus: 6`، `memory: 8g` (متغیر `REMOTION_CPUS`، `REMOTION_MEMORY`) |
| فونت | `deploy/remotion/LICENSES.md` | Vazirmatn 33.003 (OFL 1.1) در پوشهٔ مشترک `deploy/clip-assets/fonts/` (`deploy/clip-assets/LICENSES.md`) |

سرور (گفتهٔ مالک، در مخزن اندازه‌گیری نشده): حدود 120 گیگابایت RAM، 24 هستهٔ CPU، **بدون GPU**، cgroup سرویس remotion برابر 8 گیگابایت، `maxConcurrent` برابر 4، `maxQueue` برابر 10، `renderConcurrency` برابر 4، Chromium 156. یک رندر 13 صحنه‌ای، 86 ثانیه‌ای، 720x1280 حدود 233 ثانیه طول کشیده است. توجه: `clipTools.maxConcurrent` در `config/librechat.saas.yaml` الان 2 است (سقف کارهای هم‌زمان سمت api)، و `REMOTION_MAX_CONCURRENT` در compose پیش‌فرض 2؛ پیش از فاز 4 مقدار واقعی محیط production را تأیید کنید.

## معماری

```mermaid
flowchart LR
  U[کاربر: صفحهٔ /clip] --> W[ویزارد ClipWizard]
  W --> A[api: packages/api/src/clip]
  A --> LLM[مدل نوشتن استوری‌بورد: OpenRouter]
  A --> TTS[صدا: edge، OpenRouter، ElevenLabs مستقیم، خودمیزبان]
  A --> S[جست‌وجوی فوتیج چند منبعی]
  S --> SRC[(Unsplash، Wikimedia Commons، NASA، Internet Archive، Openverse عکس)]
  U -->|آپلود استریم تا 200 MB| UP[api: دریافت روی دیسک]
  UP --> FF[ffprobe و تبدیل به proxy 720p]
  FF --> VOL[(حجم مشترک clip-assets)]
  A -->|قرارداد JSON: صحنه‌ها و ارجاع فایل| R{موتور رندر}
  R -->|استوری‌بورد، سریع| RM[remotion: deploy/remotion]
  R -->|افکت‌دار| HF[hyperframes: کانتینر جدا، بدون شبکه]
  VOL --> RM
  VOL --> HF
  RM --> OUT[(MP4)]
  HF --> OUT
  OUT --> A --> U
```

جریان داده: ویزارد استوری‌بورد را می‌سازد (متن گوینده، صحنه‌ها، فوتیج انتخاب‌شده). api صدا را می‌سازد، فوتیج را روی حجم مشترک می‌گذارد و به کارگر فقط JSON و **ارجاع فایل** می‌دهد. کارگر انتخاب‌شده (`engine`) رندر می‌کند و MP4 را برمی‌گرداند. اعتبار، بازپرداخت و صف مثل امروز در api می‌ماند.

### مؤلفه‌ها و فایل‌هایی که لمس می‌شوند

| مؤلفه | فایل‌های موجود | فایل‌های تازه (طرح) |
| --- | --- | --- |
| انتخاب حالت (کارت‌ها) | `client/src/components/ClipWizard/Settings.tsx`، `client/src/store/clipWizard.ts` | `ModeCards.tsx` |
| قرارداد صحنه و موتور | `packages/api/src/clip/scene.ts`، `packages/data-provider/src/clip.ts`، `packages/api/src/clip/jobs.ts` | فیلد `engine` و `hyperframes: { template, props }` |
| کارگر HyperFrames | - | `deploy/hyperframes/` (Dockerfile، server، قالب‌ها) |
| فوتیج چند منبعی | `packages/api/src/clip/stock.ts`، `packages/api/src/clip/wizard/stockSearch.ts` | `packages/api/src/clip/footage/` (Wikimedia، NASA، Internet Archive) |
| آپلود کاربر | `packages/api/src/clip/wizard/index.ts`، `api/server/routes/clip.js` | `packages/api/src/clip/wizard/upload.ts`، `client/src/components/ClipWizard/Footage.tsx` |
| صداها | `packages/api/src/clip/voices.ts`، `packages/api/src/clip/tts/registry.ts`، `packages/data-provider/src/clip.ts` | ارائه‌دهندهٔ `elevenlabs` مستقیم، ارائه‌دهندهٔ `selfhosted`، فیلدهای `gender`، `tone`، `age`، `sampleUrl` |
| صدای خود کاربر | `packages/api/src/clip/wizard/ownVoice.ts` | بدون تغییر |

## حالت‌های ساخت (کارت‌ها)

کاربر نام موتور را نمی‌بیند. هر کارت یک نام کارکردی و یک توضیح یک‌خطی از **مدل کار** دارد:

| کارت | توضیح زیر کارت | موتور در پشت صحنه |
| --- | --- | --- |
| استوری‌بورد | «هر صحنه یک تصویر یا ویدیو و متن روی آن؛ مثل یک استوری‌بورد که صدا رویش می‌خواند.» (با عکس و فوتیج استوک یا آپلود) | Remotion |
| افکت‌دار | «بدون نیاز به ویدیو: متن شما با حرکت، نمودار، نقشه و مرحله‌ها به ویدیو تبدیل می‌شود.» | HyperFrames |

قواعد:
- نام Remotion و HyperFrames در هیچ متنی، خطایی یا لاگی که به کاربر می‌رسد نمی‌آید. مقدار `engine` فقط در قرارداد داخلی api و کارگر است.
- HyperFrames برای همه از روز اول روشن است (پاسخ 3)، ولی پشت `clipTools.hyperframes.enabled` در `config/librechat.saas.yaml`. اگر خاموش شود، کارت «افکت‌دار» نشان داده نمی‌شود و کار‌های موجود خراب نمی‌شوند.
- پیش‌فرض سمت مالک: `enabled: true` در yaml سایت؛ پیش‌فرض در شمای `clipToolsSchema`: `false` تا استقرار‌های دیگر رفتارشان عوض نشود.

## فوتیج

### منابع استوک: وضعیت، مجوز، کلید

نتیجه‌ها از صفحهٔ رسمی هر منبع و از فراخوانی واقعی API در تاریخ 2026-12-11 است. ستون «اجازه» نتیجهٔ ارزیابی این سند است، نه مشاورهٔ حقوقی.

| منبع | نوع | کلید | مجوز و شرط (دلیل) | اجازه |
| --- | --- | --- | --- | --- |
| Unsplash | عکس | `UNSPLASH_ACCESS_KEY` (دارید) | مجوز Unsplash؛ اعتبار عکاس و ثبت دانلود طبق راهنمای API (در `stock.ts` پیاده‌شده، با `utm_source=hivegpt`). **ویدیو ندارد** | مجاز (فقط عکس) |
| Wikimedia Commons | عکس و ویدیو (webm، ogv) | بدون کلید | هر فایل مجوز خودش را دارد. فراخوانی واقعی API با `extmetadata` برای جست‌وجوی ویدیو نتیجه داد، مثلاً فایل‌هایی با `CC0` و `CC BY 3.0`. با فیلتر `LicenseShortName` فقط CC0، Public Domain و CC BY / CC BY-SA با اعتبار نمایش‌داده‌شده. User-Agent مشخص و نرخ پایین لازم است | مجاز با فیلتر مجوز؛ CC BY نیاز به اعتبار روی ویدیو یا در توضیح دارد |
| NASA Images and Video Library (`images-api.nasa.gov`) | عکس و ویدیو | بدون کلید | صفحهٔ رسمی NASA: محتوای NASA «معمولاً در آمریکا مشمول کپی‌رایت نیست»؛ ذکر NASA به عنوان منبع، ادعای تأیید نکردن، و استثنای محتوای شخص ثالث که جدا علامت می‌خورد | مجاز با ذکر منبع و بدون القای تأیید؛ تصویر آدم‌ها و آرم‌ها ریسک دارد |
| Internet Archive | ویدیو (آرشیوی) | بدون کلید | جست‌وجو با `licenseurl` برای public domain نتیجهٔ بزرگ داد (459 هزار مورد)، ولی `licenseurl` را آپلودکننده می‌گذارد و گاهی غلط است | ریسک‌دار: فقط مجموعه‌های انتخاب‌شده (مثل Prelinger) پس از بازبینی دستی، نه جست‌وجوی آزاد |
| Openverse | **فقط عکس و صدا** | بدون کلید | `https://api.openverse.org/v1/` فقط `/images/` و `/audio/` دارد؛ ویدیو ندارد. فقط CC0 و PDM (`stock.ts`: `OPENVERSE_LICENCES = 'cc0,pdm'`). در آزمون ما درخواست تصویر یک بار `504` داد | مجاز برای عکس (پیش‌فرض خاموش در yaml) |
| Coverr | ویدیو | کلید API لازم است (تأیید نشده که رایگان باشد) | صفحهٔ مجوز: رایگان برای تجاری، ارائه به کاربران داخل محصول با API مجاز، فروش فایل خام و آموزش هوش مصنوعی ممنوع | مجاز فقط از راه API رسمی؛ تا کلید نیست غیرفعال |
| Mixkit | ویدیو | ندارد (API رسمی ندارد) | چند مجوز دارد (Free و Restricted)؛ بدون API فقط دانلود دستی | **ممنوع برای خودکار** (scrape خلاف شرایط است)؛ مالک می‌تواند دستی انتخاب کند |
| Pexels، Pixabay | عکس و ویدیو | بسته برای مالک | شرایط قبلاً در `clip-wizard-fa.md` ثبت شده | غیرفعال تا کلید بیاید (کد آماده است) |
| GIPHY، Tenor | - | - | در `clip-wizard-fa.md` کنار گذاشته شده | ممنوع |

**نتیجه: چه چیزی ممکن است.** بدون کلید جدید می‌توان برای هر صحنه نامزد‌های **عکس** از Unsplash و Openverse و **ویدیو** از Wikimedia Commons و NASA آورد. حجم و تنوع ویدیوی استوک بدون Pexels و Pixabay کمتر و کیفیت آن ناهم‌گون‌تر است (بیشتر فایل‌های Commons غیرتجاری‌ساخت و کوتاه‌اند). برای ویدیوی استوک تجاری مناسب‌تر باید کلید Pexels یا Pixabay یا Coverr گرفته شود؛ تا آن موقع «آپلود کاربر» جایگزین اصلی است.

### نامزد‌های هر صحنه (پاسخ 5)

- به ازای هر صحنه، `searchWizardStock` در `packages/api/src/clip/wizard/stockSearch.ts` از چند منبع فعال پرس‌وجو می‌کند و نتیجه‌ها را با `source`، `licence`، `attribution`، `previewUrl` و `durationSec` یک‌دست می‌کند.
- رابط تا 6 نامزد نشان می‌دهد (`maxStockImages: 6` فعلی)؛ کاربر یکی را برمی‌گزیند یا آپلود می‌کند یا «بدون فوتیج» می‌گوید.
- فایل انتخاب‌شده **روی سرور دانلود** و در حجم مشترک ذخیره می‌شود (بدون hotlink)؛ مجوز و اعتبار در رکورد صحنه می‌ماند و در پایان کلیپ یا توضیح نشان داده می‌شود.
- ویدیوی استوک با ffprobe بررسی و به proxy تبدیل می‌شود، مثل آپلود.

### آپلود کاربر: تا 200 مگابایت و 3 دقیقه (پاسخ 7)

مشکل فعلی: `clipTools.maxAssetMb: 55` و `REMOTION_BODY_LIMIT_MB` پیش‌فرض 80 (base64 حدود 33٪ بزرگ‌تر می‌کند)، و سقف `ownVoice.maxUploadMb: 2`. فایل 200 مگابایتی هرگز از JSON نمی‌گذرد.

طراحی:
1. **دریافت استریم روی دیسک**: `POST /api/clip/wizard/upload` با multipart، ذخیره‌ی تکه‌به‌تکه در پوشهٔ موقت (نه حافظه)، قطع فوری وقتی از `maxUploadMb` بگذرد. نوع فایل از بایت‌ها (sniff) تعیین می‌شود، نه نام یا هدر.
2. **ffprobe**: مدت، کدک، ابعاد. اگر مدت از `maxSeconds` (180) بیشتر یا فایل ویدیو/تصویر معتبر نبود، رد و پاک می‌شود.
3. **تبدیل به proxy**: ffmpeg به H.264 با ارتفاع 720، 30fps و بدون صدای اصلی (مگر کاربر خواسته). ذخیره زیر `/data/clip-assets/<userId>/<assetId>.mp4`. فایل اصلی بعد از تبدیل پاک می‌شود.
4. **ارجاع به کارگر**: صحنه فقط `assetRef: "<assetId>"` دارد. حجم `clip-assets` در compose برای api (خواندن و نوشتن) و کارگر‌ها (فقط خواندن) mount می‌شود. جایگزین اگر حجم مشترک ممکن نبود: URL امضا‌شده با عمر کوتاه روی api که کارگر از آن دانلود می‌کند. هر دو راه کارگر را از base64 بی‌نیاز می‌کنند. `maxAssetMb` فقط شمارندهٔ **همان مسیر base64 قدیمی** می‌ماند.
5. **سهمیه و پاک‌سازی**: `maxUploadsPerUser`، `userQuotaMb` (مجموع فایل‌های یک کاربر) و `ttlHours`؛ کار پاک‌سازی دوره‌ای فایل‌های منقضی و بدون پروژه را برمی‌دارد. وقتی پروژه حذف شد فایل‌هایش هم حذف می‌شوند.
6. **ایمنی**: نام فایل کاربر هرگز در مسیر دیسک نیست (فقط `assetId` تصادفی)؛ ffmpeg با آرگومان‌های ثابت و بدون shell اجرا شود؛ تعداد تبدیل هم‌زمان محدود؛ ویروس‌یابی در صورت وجود ClamAV (تأیید نشده که در این استقرار هست).

اهرم‌های تازه (همه با پیش‌فرضی که رفتار فعلی را نگه می‌دارد):

| اهرم | پیش‌فرض | فایل |
| --- | --- | --- |
| `clipTools.uploads.enabled` | `false` | `packages/data-provider/src/clip.ts` |
| `clipTools.uploads.maxUploadMb` | `200` (فقط وقتی enabled) | همان |
| `clipTools.uploads.maxSeconds` | `180` | همان |
| `clipTools.uploads.userQuotaMb` | `2000` | همان |
| `clipTools.uploads.ttlHours` | `72` | همان |
| `clipTools.uploads.dir` | `/data/clip-assets` | همان و `docker-compose.yml` |
| `clipTools.footage.sources.wikimedia` / `.nasa` / `.archive` | `false` | همان |

## صدا‌ها

هدف: **ده صدای انتخاب‌شده** با فیلتر جنسیت، لحن، سن و نمونهٔ صوتی کوتاه. صدا‌ها از ضبط‌های خود مالک ساخته می‌شوند (استودیو دارید؛ رضایت‌نامهٔ کاربر لازم نیست؛ کاربر سایت هرگز کلون نمی‌کند). `ownVoice.ts` (آپلود صدای خود کاربر برای ویدیو) همان‌طور می‌ماند.

### دو مسیر

- **A: ElevenLabs** (پولی، ابری). کیفیت بالا؛ فارسی در Eleven v3 و v4 (در لیست مدل‌های ElevenLabs و کامنت `config/librechat.saas.yaml`). Multilingual v2 (29 زبان) فارسی ندارد.
- **B: خودمیزبان روی CPU** (بدون GPU). ارزان‌تر در حجم زیاد، ولی فارسی ضعیف‌تر و مجوزهای محدودکننده.

مالک از هیچ‌کدام تجربه ندارد؛ پس هر دو را **آزمون شنیداری** (پایین) برای هر صدا مقایسه می‌کند و برای هر صدا یکی را برمی‌گزیند.

### گام‌به‌گام: ضبط صدا (برای هر ده صدا)

1. **اتاق**: اتاق کوچک و پرپرده، دور از کولر و یخچال و خیابان؛ فاصلهٔ 15 تا 20 سانتی‌متر تا میکروفون با پاپ‌فیلتر؛ تلفن و اعلان‌ها خاموش.
2. **فرمت**: WAV، تک‌کاناله، 48 کیلوهرتز، 24 بیت. بدون نویزگیر، بدون کمپرسور و بدون ریورب هنگام ضبط. اوج صدا حدود منفی 12 تا منفی 6 دسی‌بل (ElevenLabs برای PVC بلندی میانگین حدود منفی 23 تا منفی 18 دسی‌بل RMS با اوج منفی 3 را می‌خواهد).
3. **یک سبک در هر صدا**: لحن ضبط، همان لحنی است که کلون تکرار می‌کند. برای هر لحن (مثلاً خبری، گرم) ضبط جدا یا صدای جدا.
4. **متن ضبط**: متن‌های طبیعی فارسی (نه فهرست کلمه)، شامل: جمله‌های خبری و پرسشی، عدد و تاریخ و ساعت، اسم‌های خاص، کلمه‌هایی با ZWNJ (می‌روم، کتاب‌ها)، واج‌های دشوار (خ، غ، ق، ژ، ع، ح)، مکث بعد از ویرگول و نقطه، یک بند بلند 60 تا 90 ثانیه‌ای و چند جملهٔ کوتاه. حداقل یک بار هر واج در آغاز، میان و پایان کلمه.
5. **مدت**: برای ElevenLabs Instant: حداقل 1 دقیقه، ترجیحاً 1 تا 3 دقیقه (بیش از 3 دقیقه فایده ندارد و گاهی بدتر می‌کند). برای Professional: حداقل 30 دقیقه، توصیه 1 تا 3 ساعت. برای مسیر B: 10 تا 30 دقیقه برای تنظیم دقیق (تأیید نشده)، 10 تا 30 ثانیه برای مرجع بدون آموزش.
6. **کنترل**: گوش‌دادن با هدفون؛ هر اشتباه خواندن، نفس بلند، کلیک دهان و نویزی را ببرید یا دوباره بخوانید. چند فایل 30 تا 90 ثانیه‌ای بسازید، نه یک فایل چندساعته.
7. **نام‌گذاری**: `voice-01-zan-garm-30.wav` (شمارهٔ صدا، جنسیت، لحن، سن تقریبی).

### مسیر A: ElevenLabs

| مورد | Instant Voice Cloning | Professional Voice Cloning |
| --- | --- | --- |
| ورودی | 1 تا 3 دقیقه | حداقل 30 دقیقه، ایده‌آل 2 تا 3 ساعت |
| طرح لازم | از Starter به بالا (مجوز تجاری شامل می‌شود) | از Creator به بالا (1 اسلات)؛ Scale و Business اسلات بیشتر |
| شرط | فقط صدای خودتان یا با اجازه | فقط صدای خودتان؛ تأیید هویت با نمونهٔ صوتی لازم است (voice captcha) |
| کیفیت | خوب، گاهی ناهموار در فارسی | بهتر برای یک سبک ثابت |
| زمان | فوری | چند ساعت آموزش |

قیمت‌ها از صفحهٔ elevenlabs.io/pricing در 2026-12-11 (ممکن است عوض شود): Starter حدود 6 دلار در ماه، Creator حدود 22 دلار، Pro حدود 99 دلار؛ هزینهٔ هر دقیقه در طرح‌ها حدود 0.18 تا 0.36 دلار. در سایت فعلی هزینهٔ ElevenLabs از راه OpenRouter 0.00008 دلار به ازای هر نویسه است (کامنت yaml).

مراحل:
1. حساب ElevenLabs بسازید و طرح Starter (Instant) یا Creator (Professional) بخرید.
2. VoiceLab، Add a new voice، Instant Voice Clone (یا Professional)، فایل‌های WAV را بالا ببرید، نام صدا بدهید.
3. در My Voices، `voice_id` را کپی کنید.
4. روی چند جملهٔ فارسی با مدل Eleven v3 (یا v4) گوش دهید؛ تنظیم Stability و Similarity را تغییر دهید.
5. در `config/librechat.saas.yaml` زیر `clipTools.voices` یک ردیف اضافه شود. شکل ردیف امروز:
   ```yaml
   - id: 'own-nika'
     label: 'نیکا، زن، گرم و دوستانه'
     lang: 'fa'
     provider: 'openrouter'   # امروز؛ در طرح: 'elevenlabs'
     voice: '<voice_id>'
     model: 'elevenlabs/eleven-v4'
     format: 'mp3'
     estimateUsdPerKChar: 0.08
     # فیلدهای تازه در فاز 3:
     gender: 'female'          # female | male
     tone: 'warm'              # شناسهٔ tones.ts یا گروه لحن
     age: 'adult'              # young | adult | senior
     sampleUrl: '/api/clip/voices/own-nika/sample'
   ```
6. **تأیید نشده:** آیا OpenRouter یک `voice_id` سفارشی ElevenLabs را می‌پذیرد (امروز فقط نام‌هایی مثل `sarah` استفاده می‌شود). فاز 1 اسکریپت آزمون را ساخت (`scripts/voice-harness/probe-elevenlabs-voice.mjs`) ولی بدون کلید اجرا نشد؛ مالک باید آن را اجرا کند ([clip-engines-spike-fa.md](./clip-engines-spike-fa.md)). اگر نپذیرفت، ارائه‌دهندهٔ مستقیم `elevenlabs` (کلید `ELEVENLABS_API_KEY`) در `packages/api/src/clip/tts/` اضافه می‌شود. این تغییر `clipVoiceSchema` را (enum `provider`) و `voiceEntryProblem` در `voices.ts` را لمس می‌کند.
7. مجوز: فقط صدای خود مالک و استودیو، بنابراین رضایت‌نامه لازم نیست؛ شرط ElevenLabs این است که Professional فقط برای صدای خود شما باشد. شرایط خدمت را یک بار بخوانید (در این سند متن کامل بررسی نشد).

### مسیر B: خودمیزبان، فقط CPU

| مدل | فارسی | مجوز (بررسی شد) | CPU |
| --- | --- | --- | --- |
| XTTS-v2 | **ندارد**؛ 17 زبان رسمی (en، es، fr، de، it، pt، pl، tr، ru، nl، cs، ar، zh-cn، ja، hu، ko، hi) | Coqui Public Model License (غیرتجاری)؛ شرکت Coqui بسته شده و مخزن از 2024 به‌روز نیست | کند ولی ممکن | 
| GPT-SoVITS | رسمی: چینی، ژاپنی، انگلیسی، کره‌ای، کانتونی؛ فارسی ندارد مگر با آموزش دوباره | MIT (کد) | آموزش بدون GPU عملی نیست؛ استنتاج کند |
| OpenVoice v2 | تبدیل رنگ صدا (tone color) به هر زبان ورودی کار می‌کند؛ تولید مستقیم فارسی ندارد | MIT | سبک‌تر، روی CPU ممکن |
| Fish Speech / OpenAudio | فارسی تأیید نشد (ادعای «حدود صد زبان» در README برای S2؛ لیست واقعی خوانده نشد) | **Fish Audio Community License**: غیرتجاری و پژوهشی رایگان؛ تجاری فقط زیر آستانهٔ درآمد، و **Hosted Service نیاز به مجوز جدا دارد**. وزن‌های S2-Pro زیر Research License | نیاز به GPU عملاً |
| Piper و مدل‌های VITS کوچک | صدای فارسی آماده وجود دارد (تأیید شد در فاز 1: `fa_IR` با صداهای amir، ganji، gyro و غیره؛ کلون نیست) | بستهٔ `piper-tts` فعلی GPL-3.0-or-later است (نه MIT)؛ مجوز هر صدا جدا: amir و ganji داده‌ی CC0، gyro «See URL» (تأیید نشد)، magnoliasis بدون مجوز (استفاده نشود) | سریع روی CPU (در فاز 1 حدود 1 ثانیه برای 15 تا 24 ثانیه صدا) |

**جمع‌بندی صادقانه:** هیچ مدل متن‌باز بالا فارسی را رسمی با کلون صدا و بدون GPU نمی‌دهد. تنها راه عملی روی CPU که هم فارسی بدهد و هم صدای مالک را: **زنجیرهٔ دو‌مرحله‌ای**: (1) خواندن با صدای فارسی Edge یا Piper، (2) تبدیل رنگ صدا با OpenVoice به صدای مالک. نتیجه ریتم و تلفظ Edge را دارد و فقط رنگ صدا شبیه مالک است؛ لحن (خبری، گرم) را کنترل نمی‌کند. این را آزمون شنیداری باید بسنجد. مسیر B با XTTS-v2 و Fish Speech برای سرویس عمومی به‌خاطر مجوز مناسب نیست. GPT-SoVITS با آموزش فارسی نیاز به GPU دارد (در سرور نیست؛ اجارهٔ یک‌باره روی ابر ممکن است و فقط یک‌بار هزینه دارد).

### آزمون شنیداری فارسی: انتخاب A یا B برای هر صدا

1. **مواد**: 8 متن فارسی (2 خبری، 2 آموزشی، 2 گرم و روایی، 1 عدد و تاریخ، 1 اسم‌های خاص) هر کدام 15 تا 25 ثانیه، یک‌بار با A و یک‌بار با B برای هر صدا. یک مرجع پنهان: ضبط واقعی مالک.
2. **شنوندگان**: حداقل 8 فارسی‌زبان بومی، ترجیحاً از مخاطبان سایت؛ هدفون یا بلندگوی استاندارد؛ ترتیب تصادفی و کور (بدون دانستن A یا B).
3. **نمره (MOS)**: هر نمونه 1 تا 5 در سه محور: طبیعی بودن، درستی تلفظ، شباهت به صدای مرجع. یک ستون «غلط خواندن» (تعداد واژه‌های غلط).
4. **A/B کور**: در هر جفت، «کدام را ترجیح می‌دهید؟» و دلیل کوتاه.
5. **آستانه‌ها**: صدا از مسیری انتخاب می‌شود که میانگین MOS طبیعی بودن ≥ 3.8 و تلفظ ≥ 4.0 دارد و غلط‌خوانی کمتر از 2 واژه در 100 واژه. اگر هر دو مسیر زیر آستانه‌اند، آن صدا کنار گذاشته می‌شود. اگر هر دو بالای آستانه‌اند، مسیر بهتر در A/B (حداقل 60٪ ترجیح) برنده است؛ در تساوی، ارزان‌تر (B).
6. **خروجی**: جدول `docs/saas/voices-listening-test-fa.md` (فایل جدا در فاز 3) با نمرهٔ هر صدا و مسیر انتخاب‌شده.

### رابط انتخاب صدا

- فیلتر جنسیت (زن، مرد)، لحن (از `tones.ts`: 11 لحن) و سن (جوان، میان‌سال، سالمند) در `client/src/components/ClipWizard/Settings.tsx`.
- هر صدا دکمهٔ «نمونه» با فایل کوتاه 8 تا 12 ثانیه‌ای (از قبل ساخته‌شده و در پایگاه‌داده ذخیره، مثل نمونه‌های فعلی که «به‌هزینهٔ پلتفرم» ساخته می‌شوند و از کاربر کم نمی‌شود).
- `ownVoice.ts` و `OwnVoice.tsx` بدون تغییر.

## کاتالوگ HyperFrames

HyperFrames: مجوز Apache 2.0 (فایل LICENSE مخزن `heygen-com/hyperframes` خوانده شد)؛ HTML، CSS و جاوااسکریپت به MP4 قطعی. نیازمندی: Node.js 22.19 یا بالاتر و FFmpeg. فرمت‌ها: MP4، MOV، WebM، GIF، PNG sequence، HLS. مدیای افزوده (فونت، موسیقی، فوتیج) مجوز خودش را دارد. مخزن می‌گوید «حدود 450 بلوک و مؤلفهٔ آماده» (registry: 456 مورد: 8 نمونه، 210 بلوک، 238 مؤلفه). فهرست زیر از `registry/registry.json` در شاخهٔ main در 2026-12-11 است.

**قاعدهٔ ایمنی (غیرقابل مذاکره):** مدل **هرگز** HTML دلخواه تولید نمی‌کند و HTML تولید‌شدهٔ مدل در Chromium سرور اجرا نمی‌شود. تنها دو شکل مجاز است: (الف) قالب‌های بررسی‌شده با `props` به شکل JSON که با شمای ثابت اعتبارسنجی می‌شود (HyperFrames خودش متغیرهای مجاز را با `data-composition-variables` اعلام می‌کند)؛ (ب) اگر روزی HTML دلخواه لازم شد، فقط در کانتینر ایزوله بدون شبکه، بدون mount دیگر، با CPU و RAM و زمان محدود. قالب‌ها GSAP و کتابخانه‌ها را از CDN بارگذاری می‌کنند؛ در کارگر باید همه‌چیز محلی (vendored) باشد و شبکهٔ کانتینر بسته.

### طبقه‌بندی (needsFootage)

`none` = بدون هیچ فوتیج ویدیو می‌سازد؛ `optional` = با فوتیج بهتر ولی بدون آن هم کامل؛ `required` = بدون فوتیج بی‌معناست. **طبقه‌بندی بر پایهٔ نام و توضیح بلوک است؛ فاز 1 با اسکریپت `scripts/hyperframes-audit.mjs` HTML هر بلوک را خواند (تگ `video`، `img`، متغیرهای رسانه، `data-slot`). نتیجه: 375 none، 76 optional، 5 required و 125 اختلاف با ستون زیر؛ ستون زیر از روی نام نوشته شده و در برابر خروجی audit معتبر نیست ([clip-engines-spike-fa.md](./clip-engines-spike-fa.md)).** ریسک فارسی/RTL: **ک** کم، **م** متوسط (متن محدود)، **ز** زیاد (حرکت حرف‌به‌حرف یا متن لاتین ثابت).

| شناسهٔ خانواده | نام فارسی | needsFootage | ورودی‌ها (props) | ریسک | فاز | شناسه‌های رجیستری |
| --- | --- | --- | --- | --- | --- | --- |
| `hf-typography` | تایپوگرافی متحرک (عنوان و جمله) | none | متن، رنگ، فونت | م | 4 | `hw-title`، `hw-write-title`، `hw-path-text`، `hw-text-cloud`، `hw-scribble-transition`، `glass-hero`، `glass-shard-title`، `wireframe-portal-title`، `yt-prism-title`، `canopy-part-title`، `weight-wave`، `vfx-text-cursor`، `split-flap-board`، `news-ticker`، `editorial-flash-overlay`، `extruded-logo`، `logo-outro`، `yt-logo-intro`، `blue-sweater-intro-video`، `code-slice-hero` |
| `hf-kinetic-type-parts` | قطعه‌های حرکت متن | none | متن | **ز** (بسیاری حرف‌به‌حرف) | 4 (فقط حالت کلمه‌ای) | `bottom-up-letters`، `top-down-letters`، `char-slam-explode`، `text-stagger`، `text-shimmer`، `typewriter`، `typed-prompt`، `scramble-reveal`، `matrix-decode`، `morph-text`، `kinetic-center-build`، `kinetic-type-swap`، `headline-slam`، `blur-in`، `blur-out-up`، `tracking-in`، `per-word-crossfade`، `per-word-rise`، `line-by-line-slide`، `line-swap`، `streaming-text`، `stitched-text-draw`، `text-match-cut`، `type-match-cut`، `text-state-swap`، `texture-mask-text`، `particle-text-dissolve`، `rgb-glitch-text`، `variable-axis-type`، `variable-font-flex`، `mk-emphasis-type`، `inline-highlight`، `marker-highlight`، `strikethrough-replace`، `staggered-fade-up`، `stagger-cascade`، `stagger-lattice` |
| `hf-titlecards` | کارت‌های عنوان و پایان | none | عنوان، زیرعنوان، لوگو | م | 4 | `titlecard-calm`، `titlecard-lockup`، `cta-close`، `cta-lockup`، `logo-brand-close`، `logo-sting`، `logo-wall`، `wordmark-tiles`، `store-badge-lockup`، `trust-strip` |
| `hf-lower-thirds` | زیرنویس‌نام و نوار اطلاعات | none (روی ویدیو: optional) | نام، عنوان | م | 4 | `lower-third-bild`، `lt-accent-underline`، `lt-bold-block`، `lt-clean-bar`، `lt-color-block`، `lt-dark-card`، `lt-kicker-name`، `lt-mask-reveal`، `lt-neon-border`، `lt-side-rule`، `lt-soft-pill`، `lt-stack-bars`، `yt-lower-third` |
| `hf-data-charts` | نمودار، شمارنده، مسابقهٔ نمودار | none | آرایهٔ اعداد و برچسب‌ها | م (برچسب فارسی، ارقام) | 4 | `data-chart`، `bar-chart-race`، `mk-line-graph`، `mk-progress-stat`، `apple-money-count`، `heatmap`، `week-in-merges`، `ai-answer-rank`، `animated-bar-chart`، `chart-story`، `decline-chart`، `count-up`، `number-pop-in`، `number-wheel`، `conic-progress-ring`، `star-rating-fill`، `cut-the-curve`، `mk-usage-arc`، `oscilloscope-trace`، `waveform` |
| `hf-maps` | نقشه‌های متحرک | none | کشور/ناحیه، نقطه‌ها، برچسب | م | 4 | `world-map`، `us-map`، `us-map-bubble`، `us-map-flow`، `us-map-hex`، `spain-map`، `nyc-paris-flight`، `north-korea-locked-down`، `arc-motion-path`، `offset-path-traveler` |
| `hf-steps-timeline` | مرحله‌ها، فلوچارت، خط زمان | none | فهرست مرحله‌ها | م (جهت RTL فلوچارت) | 4 | `flowchart`، `flowchart-vertical`، `decision-tree` (نمونه)، `hw-pipeline`، `onboarding-stepper-flow`، `signup-flow`، `marker-checklist-card`، `beat-timeline`، `state-chip-rail`، `mk-specs-list`، `constellation-hub`، `locked-nucleus-orbit`، `three-orbiting-cards` |
| `hf-handdrawn` | روی‌صفحه‌نویسی و حاشیه‌نگاری دست‌نویس | none | شکل، متن | م | 4 | `hw-frame`، `hw-arrow`، `hw-boil`، `hw-box-label`، `hw-callout-circle`، `hw-underline`، `whiteboard-ink`، `vox-annotate`، `outline-draw`، `svg-line-draw-loader`، `svg-stroke-trace`، `ink-bleed-reveal`، `yt-circle-pointer`، `yt-feather-highlight`، `mk-callout-highlight`، `cursor-annotate` |
| `hf-code` | کد و تفاوت کد | none | کد، زبان | ک (کد LTR) | 5 | `code-3d-extrude`، `code-diff`، `code-highlight`، `code-morph`، `code-particle-assemble`، `code-scroll`، `code-shader-dissolve`، `code-snippet-apple-terminal-pro`، `code-snippet-dark-2026`، `code-snippet-dark-modern`، `code-typing`، `code-terminal-run`، `terminal-simulator`، `telemetry-hud` |
| `hf-ui-mock` | ماکاپ رابط، اعلان، چت | none | متن پیام‌ها | م (RTL در حباب‌ها) | 5 (برند: ریسک علامت تجاری) | `ai-chat-reveal`، `chatgpt-exchange`، `claude-exchange`، `message-thread-reveal`، `thread-message-stack`، `chat-message`، `chat-thread`، `slack-notification-ad`، `macos-notification`، `liquid-glass-notification`، `native-notification-pop`، `notification-cascade`، `notification-pileup`، `notification-stack`، `instagram-follow`، `tiktok-follow`، `x-post`، `x-follow-card`، `reddit-post`، `yt-comment-card`، `spotify-card`، `share-sheet-carousel`، `ios26-liquid-glass`، `liquid-glass-widgets`، `macos-tahoe-liquid-glass`، `app-showcase`، `heygen-avatar-promo-card`، `vpn-youtube-spot`، `notes-reveal`، `notes-typing`، `ui-3d-reveal`، `vfx-iphone-device`، `device-frame-stage`، `browser-device-stage`، `multi-device-splay`، `parallax-device-dive`، `social-proof-card`، `testimonial-card`، `testimonial-proof-card`، `typing-indicator` و مؤلفه‌های cursor (`agent-cursor`، `cursor-*`، `dart-cursor`، `magnetic-cursor`، `multiplayer-cursors`، `oversized-cursor`، `touch-indicator`، `press-ripple`، `gesture-tap`) |
| `hf-3d-product` | سه‌بعدی و محصول | optional (تصویر محصول) | تصویر، رنگ | ک | 5 | `product-turntable`، `cuboid-carousel`، `exploded-stack`، `gallery-tunnel`، `orbit-card`، `camcorder-hud`، `camera-rig-depth-stack`، `camera-scan-gate`، `frost-sequence-camera-orbit`، `spotlight-card`، `grid-card-assemble` |
| `hf-carousels` | چرخ‌فلک تصاویر | optional (تصویر) | 5 تا 6 تصویر | ک | 5 | `carousel-circle-1` تا `carousel-circle-5`، `carousel-orbit-1` تا `-5`، `carousel-path-1` تا `-5`، `carousel-text-circle-1` تا `-5`، `carousel-vision-1` تا `-5` |
| `hf-backgrounds` | پس‌زمینهٔ تولیدی و شیدر | none | رنگ‌ها، سرعت | ک | 4 | `aurora`، `blob`، `chrome-orb`، `cosmic-orb`، `color-wheel`، `flowing-gradient`، `fractal-noise`، `gabor-noise`، `halftone-field`، `hologram`، `holographic`، `liquid-metal`، `marble`، `mesh-gradient`، `mk-background`، `nebula`، `obsidian`، `plasma`، `plastic`، `prism`، `ridged-burn`، `ripple-waves`، `ripples`، `sine-wave`، `snow`، `spiral`، `spiral-galaxy`، `starfield`، `strands`، `stripes`، `sun-burst`، `swirl`، `swirl-vortex`، `thin-film`، `voronoi`، `water`، `worley-noise`، `yt-lcd-background`، `yt-vertical-fill`، `vfx-liquid-background`، `falling-lines`، `godrays`، `goo`، `gooey-split`، `blob`، `mesh-gradient-bg`، `aurora-drift`، `dynamic-grid`، `grain-field`، `grain-overlay`، `vignette` |
| `hf-transitions` | انتقال بین صحنه‌ها | optional | ندارد (روی صحنه‌ها) | ک | 4 | `transitions-3d`، `transitions-blur`، `transitions-cover`، `transitions-destruction`، `transitions-dissolve`، `transitions-distortion`، `transitions-grid`، `transitions-light`، `transitions-mechanical`، `transitions-other`، `transitions-push`، `transitions-radial`، `transitions-scale`، `cross-warp-morph`، `domain-warp-dissolve`، `flash-through-white`، `whip-pan`، `whip-pan-cut`، `beat-freeze-cut`، `chromatic-aberration-wipe`، `colorama-wipe`، `directional-wipe`، `grid-pixelate-wipe`، `halftone-dissolve`، `iris-reveal`، `sdf-iris`، `curtain-reveal`، `torn-paper-rip`، `slit-scan-reveal`، `zoom-through-transition`، `match-cut`، `micro-transitions`، `fade-through`، `shared-axis-y`، `shared-axis-z`، `page-slide`، `mk-clone-wall-transition`، `before-after-wipe` |
| `hf-camera-vfx` | حرکت دوربین و جلوهٔ ویژه | optional | ندارد | ک | 4 تا 5 | `camera-dolly-zoom`، `cinematic-zoom`، `rack-focus`، `focus-rack`، `focus-swap`، `focus-blur-resolve`، `push-in`، `pull-back-reveal`، `parallax-zoom`، `parallax-unzoom`، `pan-stations`، `camera-shake`، `drift-hold`، `yt-camera-move`، `scroll-camera-story`، `chromatic-radial-split`، `chromatic-aberration`، `frost`، `gravitational-lens`، `thermal-distortion`، `lens-flare`، `light-edge`، `light-leak`، `organic-light-leak-overlay`، `light-sweep-pass`، `vfx-anamorphic-flare`، `glitch`، `vfx-magnetic`، `vfx-portal`، `vfx-shatter`، `vfx-liquid-glass`، `freeze-frame-dressing`، `motion-blur`، `echo-smear`، `echo-trail`، `shutter-slam`، `rubber-band-bumper`، `velocity-throw-snap`، `physical-exit`، `ascii-render-pass`، `ordered-dither-pass`، `ascii-trail-reveal`، `path-tracing` (راهنما)، `cinemagraph`، `yt-screen-warp`، `filmed-screen`، `ui-focus-zoom` |
| `hf-motion-atoms` | اتم‌های حرکت و عنصر‌ها | none | - | ک | 4 | `badge-pop`، `beat-accent`، `beat-pulse-background`، `card-resize`، `caret-swap`، `confetti`، `extended-keyframe`، `facet-morph`، `gloss-sweep`، `icon-morph-beat`، `icon-swap`، `input-feedback`، `keyframe-scrub-stack`، `menu-morph`، `modal-morph`، `morph-swap`، `panel-reveal`، `paper-collage-reveal`، `particle-image-reveal`، `pendulum-swing`، `perspective-marquee`، `pull-to-refresh`، `radial-surround`، `scan-band`، `scroll-feed`، `segmentation-flood`، `separator`، `settings-toggle-flow`، `sheet-spring-up`، `shimmer-sweep`، `skeleton-reveal`، `slot-machine-roll`، `soft-blob-touch`، `soft-blur-in`، `spring-pop`، `spring-stack-shuffle`، `split-tilt-cards`، `sticky-mock-swap`، `stop-motion-cadence`، `success-check`، `svg-mask-reveal`، `swipe-rail`، `tabs-slide-indicator`، `three-orbiting-cards`، `ticker-takeover`، `toggle-flip`، `tracing-beam`، `overwhelm-surround`، `lottie-character-walk`، `mk-placeholder-grid`، `mk-callout-highlight`، `avatar-cloud`، `avatar-group-hover`، `comparison-split`، `grade-split-reveal`، `screen-flow-carousel`، `cursor-*` (در `hf-ui-mock`) |
| `hf-captions-text` | کپشن متحرک (متن گفتار، بدون ویدیو) | none (با کلمه‌زمان) | متن و زمان‌بندی کلمه | **ز** | 4 (حالت متن) | `caption-blend-difference`، `caption-camera-follow`، `caption-clip-wipe`، `caption-editorial-emphasis`، `caption-emoji-pop`، `caption-glitch-rgb`، `caption-gradient-fill`، `caption-highlight`، `caption-kinetic-slam`، `caption-matrix-decode`، `caption-neon-accent`، `caption-neon-glow`، `caption-parallax-layers`، `caption-particle-burst`، `caption-pill-karaoke`، `caption-texture`، `caption-weight-shift` |
| `hf-captions-video` | کپشن متحرک روی ویدیوی کاربر | **required** | ویدیو، زمان‌بندی کلمه | **ز** | 5 (پاسخ 9) | همان `caption-*` روی ویدیو؛ مهارت captions-and-recuts (کپشن، کارت‌های طراحی‌شده، حذف مکث) |
| `hf-examples` | نمونه‌های کامل | none | متن و داده | م | 4 | `decision-tree`، `kinetic-type`، `nyt-graph`، `play-mode`، `product-promo`، `swiss-grid`، `vignelli`، `warm-grain` |
| `hf-explainer-styles` | سبک‌های مفهوم‌نما (`/style-sampling`) | none | موضوع، متن | م | 5 | Collage Explainer، Finance Explainer، Animated Science Explainer، 3D Brand Explainer، 3D True Crime |
| `hf-flat-explainer` | مفهوم‌نمای کارتونی تخت | none | متن و صحنه‌ها | م | 5 | مهارت `/hyperframes` + راهنمای faceless-explainer: تایپوگرافی، دیاگرام، گرافیک انتزاعی و داده بدون فوتیج |
| `hf-site-intro` | معرفی از روی URL سایت | optional | URL (دریافت سمت سرور) | م | 5 (ریسک SSRF: فقط با کانتینر ایزوله) | راهنمای product-launch-video و website-to-video |
| `hf-pr-docs` | PR و changelog و سند به ویدیو | none | متن/Markdown | ک | 5 | راهنمای pr-to-video؛ `code-diff` و `week-in-merges` |
| `hf-slides` | اسلاید و ارائه | none | اسلایدها | م | 5 (خروجی deck است، نه MP4) | مهارت `/slideshow` (خروجی قابل پیمایش؛ برای MP4 باید جدا رندر شود) |
| `hf-lottie-svg` | Lottie و SVG | optional | فایل | ک | 5 | آداپتور‌های Lottie و SVG؛ `lottie-character-walk`؛ مجوز فایل Lottie جدا بررسی شود (در `clip-wizard-fa.md` LottieFiles باندل نشده) |
| `hf-figma` | حرکت از Figma | optional | پیوند Figma | م | 5 | مهارت `/figma` (نیاز به دسترسی کاربر؛ خارج از طرح فعلی) |
| `hf-remotion-port` | انتقال پروژهٔ Remotion | none | - | - | 5 | مهارت `/remotion-to-hyperframes` (ابزار مهاجرت، نه ویژگی کاربر) |
| `hf-reverse` | بازسازی ویدیو از روی ویدیو | required | ویدیوی مرجع | - | خارج از طرح | `/reverse-any-video` (حقوق ویدیوی مرجع؛ بدون تصمیم مالک) |
| `hf-music-media` | موسیقی، افکت صوتی و رسانه | optional | - | ک | 5 | `/media-use`؛ بخشی نیاز به HeyGen API دارد: **غیرفعال** |
| `hf-avatar` | مجری آواتار | required (حساب HeyGen) | - | - | خارج از طرح | `avatar-presenter` و `heygen-avatar-promo-card`؛ نیازمند سرویس پولی HeyGen، بدون تصمیم مالک |
| `hf-render-features` | قابلیت‌های رندر | - | - | - | 4 | MP4، WebM شفاف (CPU سنگین، VP9)، MOV، GIF، PNG sequence، HLS، 4K، HDR، `--quality draft` برای پیش‌نمایش |

یادداشت‌ها: (1) بعضی شناسه‌ها (مثل `cursor-*`) به چند خانواده می‌خورند؛ هر شناسه در فاز 1 اسکریپت audit دقیقاً یک خانواده می‌گیرد و عدد کل (456) با رجیستری تطبیق می‌خورد. (2) هر قالبی که علامت تجاری شخص ثالث دارد (چت‌جی‌پی‌تی، اسلک، اینستاگرام، تیک‌تاک، اسپاتیفای، یوتیوب، ردیت، X، اپل) به‌صورت پیش‌فرض در کاتالوگ کاربر **نیست**؛ فقط با بازبینی حقوقی. (3) خروجی «بدون فوتیج» طبق پاسخ 8: خانواده‌های `none` پیام متن را با حرکت می‌رسانند، یعنی `hf-typography`، `hf-data-charts`، `hf-maps`، `hf-steps-timeline`، `hf-handdrawn`، `hf-backgrounds`.

### فارسی و راست‌به‌چپ: خطرها

- **اتصال حروف**: هر انیمیشن حرف‌به‌حرف (خانوادهٔ `hf-kinetic-type-parts`) اتصال حروف عربی/فارسی را می‌شکند. در قالب‌های فارسی فقط حرکت **کلمه‌ای** یا **خطی** مجاز است.
- **ZWNJ و bidi**: نیم‌فاصله باید حفظ شود؛ ترکیب متن فارسی با ارقام و واژه‌های لاتین جهت اشتباه نگیرد (`dir="rtl"`، `unicode-bidi: plaintext`).
- **فونت**: Vazirmatn (OFL 1.1) محلی با `@font-face`؛ قالب‌ها با فونت‌های ثابت لاتین فارسی را به فونت ناخواسته برمی‌گردانند.
- **ارقام**: ارقام فارسی در شمارنده‌ها و نمودارها؛ `count-up` و `number-wheel` ارقام ASCII می‌سازند.
- **جهت حرکت**: ورود از راست، پیشرفت نمودار و فلوچارت از راست به چپ.
- **متن ثابت لاتین** داخل قالب‌ها (برچسب‌ها، «Follow») باید prop شوند.

## اهرم‌های پیکربندی (تازه)

| نام | پیش‌فرض در شما | فایل |
| --- | --- | --- |
| `clipTools.hyperframes.enabled` | `false` در شما؛ `true` در `config/librechat.saas.yaml` | `packages/data-provider/src/clip.ts` |
| `clipTools.hyperframes.templates` (فهرست مجاز شناسه‌ها) | فهرست خالی = هیچ | همان |
| `clipTools.hyperframes.timeoutSec` | `600` | همان |
| `clipTools.hyperframes.maxConcurrent` | `1` | همان |
| `clipTools.hyperframes.maxQueue` | `4` | همان |
| `HYPERFRAMES_SERVICE_URL`، `HYPERFRAMES_SERVICE_TOKEN` | خالی | `docker-compose.yml`، `.env.example`، `.env.coolify.example` |
| `HYPERFRAMES_CPUS`، `HYPERFRAMES_MEMORY` | `4`، `6g` | `docker-compose.yml` (سرویس `hyperframes`) |
| `clipTools.uploads.*` | بخش فوتیج بالا | `packages/data-provider/src/clip.ts` |
| `clipTools.footage.sources.*` | بخش فوتیج بالا | همان |
| `clipTools.voices[].gender/tone/age/sampleUrl` | اختیاری | `packages/data-provider/src/clip.ts` (`clipVoiceSchema`) |
| `clipTools.studioVoices.enabled` | `false` (در شما و در yaml سایت) | `packages/data-provider/src/clipStudioVoice.ts` |
| `clipTools.studioVoices.maxUploadMb`، `minSeconds`، `maxSeconds`، `maxVoices` | `100`، `10`، `600`، `30` | همان |
| `clipTools.studioVoices.sampleTextFa/sampleTextEn` | جملهٔ ۸ تا ۱۲ ثانیه‌ای | همان |
| `clipTools.studioVoices.elevenlabs.model/stability/similarity/estimateUsdPerKChar` | `eleven_v3`، `0.5`، `0.75`، `0.3` | همان |
| `clipTools.studioVoices.selfhosted.estimateUsdPerKChar/timeoutSec/piperVoice` | `0.02`، `120`، `amir` (فقط `amir` یا `ganji`) | همان |
| `ELEVENLABS_API_KEY` (مسیر A) | خالی؛ بدون آن مسیر A «پیکربندی نشده» می‌شود | `.env.example`، `.env.coolify.example` |
| `VOICES_SERVICE_URL`، `VOICES_SERVICE_TOKEN` (مسیر B؛ توکن ۳۲ نویسه یا بیشتر) | `http://voices:3400`، از `SERVICE_HEX_64_VOICES` | `docker-compose.yml`، `.env.example` |
| `SERVICE_HEX_64_VOICES`، `SERVICE_HEX_64_PIPER` | باید ساخته شوند (`openssl rand -hex 32`) | `.env.coolify.example` |
| `CLIP_VOICES_DIR` (ضبط‌ها، خصوصی) | `/data/clip-voices` | `.env.example` |
| `VOICES_CPUS`، `VOICES_MEMORY`، `VOICES_THREADS`، `VOICES_MAX_CONCURRENT`، `VOICES_MAX_QUEUE`، `PIPER_CPUS`، `PIPER_MEMORY` | `8`، `16g`، `8`، `1`، `4`، `2`، `2g` | `docker-compose.yml` (سرویس‌های `voices` و `piper`) |
| `clipTools.maxAssetMb` | `55` بدون تغییر | `config/librechat.saas.yaml` |
| `REMOTION_BODY_LIMIT_MB` | `80` بدون تغییر | `deploy/remotion/src/server.mjs` |
| `clipTools.maxConcurrent`، `REMOTION_MAX_CONCURRENT`، `REMOTION_RENDER_CONCURRENCY` | بدون تغییر (پاسخ 20) | `config/librechat.saas.yaml`، `docker-compose.yml` |

هر اهرم تازه با پیش‌فرضی در شما است که رفتار فعلی را حفظ می‌کند، و در شما و `config/librechat.saas.yaml` با کامنت و در `packages/data-provider/src/clip.ts` با آزمون ثبت می‌شود (طبق AGENTS.md).

## اعتبار و صورت‌حساب

- قیمت HyperFrames برابر Remotion (پاسخ 19): همان فرمول مدت و صحنه در `packages/api/src/clip/wizard/estimate.ts` و `render.ts`؛ فقط `engine` فرق می‌کند و هیچ ضریب جدا نیست.
- قانون اعتبار می‌ماند: نگه‌داشتن اعتبار پیش از رندر، تسویه با هزینهٔ واقعی؛ **خطای کارگر یا ارائه‌دهنده یعنی بازپرداخت کامل** (بخش «قانون اعتبار» در `clip-wizard-fa.md`).
- آپلود و جست‌وجوی فوتیج رایگان است؛ فقط رندر و صدای پولی مصرف اعتبار می‌کنند.
- صدا‌ها مثل امروز: نمونه‌ها به‌هزینهٔ پلتفرم، تولید صدای پولی از اعتبار کاربر.

## منابع سرور

- HyperFrames **کانتینر جدا** با سقف خودش (`cpus`، `memory`، `deploy.resources.limits.pids`، `read_only`، `tmpfs` برای `/tmp`، `network_mode` بدون خروجی، `cap_drop: [ALL]`). Chromium داخل آن؛ حجم `clip-assets` فقط خواندنی.
- `renderConcurrency` و `REMOTION_MAX_CONCURRENT` Remotion بدون تغییر؛ سرویس Remotion هم‌چنان cgroup 8 گیگابایت.
- برآورد: 120 گیگابایت RAM و 24 هسته جا برای HyperFrames با 4 هسته و 6 گیگابایت دارد. **زمان رندر HyperFrames روی این سرور اندازه‌گیری نشده**؛ فاز 1 آن را برای یک قالب 30 ثانیه‌ای 720x1280 با `--quality draft` و `standard` می‌سنجد.
- بدون GPU: قالب‌های WebGL و شیدر (`hf-backgrounds`، `hf-3d-product`) با نرم‌افزار (SwiftShader/ANGLE) رندر می‌شوند و ممکن است چند برابر کندتر باشند؛ فاز 1 هر خانواده را زمان‌سنجی می‌کند و خانوادهٔ کند را از کاتالوگ حذف می‌کند.

## امنیت

- مدل هرگز HTML یا JS تولید نمی‌کند که اجرا شود (بالا). فقط شناسهٔ قالب و `props` اعتبارسنجی‌شده.
- `props` با شمای ثابت: طول متن، رنگ‌ها با regex، URL نه (فقط `assetRef`).
- کانتینر HyperFrames بدون شبکه؛ GSAP و فونت‌ها محلی؛ بدون دسترسی به Mongo، api یا اینترنت.
- آپلود: نوع از بایت‌ها، نام تصادفی، اجرای ffmpeg بدون shell، سهمیه، پاک‌سازی (بخش آپلود).
- جست‌وجوی منابع فقط به میزبان‌های فهرست‌سفید (مثل `OPENVERSE_HOSTS` در `stock.ts`) و دانلود روی سرور با سقف اندازه؛ پاسخ‌های هدایت‌شده به میزبان‌های داخلی رد می‌شوند.
- نام موتور و میزبان‌های داخلی (`remotion`، `hyperframes`) هرگز به کاربر نمی‌رسد.
- `hf-site-intro` (دریافت URL) فقط با SSRF-guard و در کانتینر ایزوله.

## خطرها

| خطر | اثر | کاهش |
| --- | --- | --- |
| فارسی در قالب‌های HyperFrames خراب شود | کل ایدهٔ «افکت‌دار» برای فارسی بی‌ارزش | فاز 1 spike؛ بدون عبور، فاز 4 شروع نمی‌شود |
| ویدیوی استوک کم و ضعیف بدون Pexels و Pixabay | کلیپ‌های استوری‌بورد یکنواخت | آپلود، عکس Unsplash، و کلید Coverr/Pexels بعداً |
| مجوز CC BY در Commons | اعتبار لازم | ذخیره و نمایش اعتبار؛ پیش‌فرض فقط CC0 و PD |
| مسیر B فارسی ضعیف | صدای ناطبیعی | آزمون شنیداری؛ حذف صدا |
| مجوز Fish Audio و Coqui | ممنوعیت سرویس تجاری | استفاده نمی‌شود |
| HyperFrames کند روی CPU | صف پر | کانتینر جدا، `maxConcurrent: 1`، زمان‌سنجی، حذف خانوادهٔ کند |
| `voice_id` سفارشی از راه OpenRouter کار نکند | تغییر ارائه‌دهنده | spike فاز 1، ارائه‌دهندهٔ مستقیم ElevenLabs |
| آپلود 200 مگابایتی دیسک را پر کند | از کار افتادن سرور | سهمیه و TTL و پاک‌سازی |
| هم‌گام نبودن قرارداد api و کارگر | رندر خراب | آزمون هم‌گامی `themeDrift.spec.ts` و آزمون قرارداد برای `engine` |
| شاخهٔ پایه `dev` محلی نبود | ادغام ناهم‌خوان | هنگام PR به `dev` تغییر هدف داده شود |

## برنامهٔ آزمون

- واحد: شمای `clipToolsSchema` (اهرم‌های تازه)، `voiceEntryProblem`، فیلتر نامزد‌های فوتیج و مجوز، اعتبارسنجی `props` قالب، آپلود (حد اندازه و مدت، نوع دروغین، قطع وسط راه).
- قرارداد: آزمون هم‌گامی scene بین api و `deploy/remotion/` و `deploy/hyperframes/`.
- کارگر: `deploy/remotion/test/` برای ارجاع فایل به‌جای base64؛ آزمون‌های تازه برای HyperFrames.
- رابط: Jest برای کارت‌ها، انتخاب فوتیج و فیلتر صدا (UI دیده نمی‌شود، مثل قاعدهٔ مخزن).
- دستی: رندر واقعی هر قالب فاز 1 و 4، شنیدن صداها، آزمون شنیداری. این بخش‌ها را فقط مالک می‌تواند تأیید کند.

## فازها

### فاز 1: spike فارسی (HyperFrames و صدا)

نتیجه و آنچه اجرا نشد: [clip-engines-spike-fa.md](./clip-engines-spike-fa.md).

کارها:
- `deploy/hyperframes/` (تازه): Dockerfile (Node 22.19+، FFmpeg، Chromium)، فونت Vazirmatn محلی، GSAP محلی، اسکریپت رندر یک قالب با JSON props.
- `deploy/hyperframes/spike/`: سه قالب آزمایشی: یک عنوان، یک متن کلمه‌ای، یک شمارنده/نمودار با برچسب فارسی؛ هر کدام با متن فارسی، عدد فارسی و واژهٔ لاتین.
- `scripts/hyperframes-audit.mjs` (تازه): HTML هر شناسهٔ رجیستری را می‌خواند و `needsFootage` و خانواده را تعیین می‌کند؛ عدد کل را با 456 تطبیق می‌دهد.
- `docs/saas/clip-engines-spike-fa.md` (تازه): نتایج.
- صدا: ساخت دست‌کم دو صدا با هر دو مسیر؛ آزمون `voice_id` سفارشی ElevenLabs از راه OpenRouter؛ اجرای OpenVoice روی CPU.

معیار پذیرش (قابل آزمون):
1. در 3 رندر 720x1280، حروف فارسی **متصل‌اند** (بررسی چشمی روی 5 فریم کلیدی هر کدام و مقایسه با تصویر مرجع)، فونت Vazirmatn است، نیم‌فاصله دیده می‌شود.
2. ترکیب «ارقام و لاتین در جمله فارسی» ترتیب درست دارد.
3. هیچ قالب حرف‌به‌حرف در خروجی فارسی نیست (یا برای فارسی کنار گذاشته شده).
4. زمان رندر هر قالب 30 ثانیه‌ای ثبت و زیر 300 ثانیه است، وگرنه خانوادهٔ آن علامت «کند» می‌خورد.
5. کانتینر بدون شبکه رندر را کامل می‌کند (تست با `network_mode: none`).
6. نتیجهٔ `voice_id` سفارشی ElevenLabs: پذیرفته یا ردشده، ثبت‌شده.
7. اسکریپت audit برای هر 456 شناسه یک خانواده و `needsFootage` می‌دهد.
8. اگر معیار 1 یا 3 شکست خورد، فاز 4 متوقف و مالک مطلع می‌شود.

### فاز 2: انتخاب فوتیج و آپلود ویدیو

کارها:
- `packages/api/src/clip/footage/` (تازه): منبع‌های Wikimedia Commons، NASA، Internet Archive (مجموعه‌های فهرست‌سفید)، یک‌دست‌سازی خروجی با مجوز و اعتبار.
- `packages/api/src/clip/wizard/stockSearch.ts`: چند منبع در یک فراخوانی، نامزد‌ها به ازای هر صحنه.
- `packages/api/src/clip/wizard/upload.ts` (تازه) و مسیر در `api/server/routes/clip.js`: استریم، ffprobe، proxy، سهمیه، TTL، پاک‌سازی.
- `packages/data-provider/src/clip.ts`: اهرم‌های `uploads` و `footage`.
- `packages/api/src/clip/scene.ts` و `deploy/remotion/src/storyboard.mjs`: `assetRef` و خواندن از حجم مشترک (همراه با `themeDrift.spec.ts`).
- `docker-compose.yml`: حجم `clip-assets`.
- `client/src/components/ClipWizard/Footage.tsx` (تازه): نمایش نامزد‌ها، آپلود با نوار پیشرفت.

معیار پذیرش:
1. فایل 200 مگابایتی و 3 دقیقه‌ای آپلود می‌شود و رندر با `assetRef` تمام می‌شود؛ فایل 201 مگابایتی یا 181 ثانیه‌ای با پیام روشن رد می‌شود.
2. مصرف RAM api هنگام آپلود 200 مگابایتی از 100 مگابایت بیشتر بالا نمی‌رود (استریم).
3. کار base64 قدیمی با `maxAssetMb: 55` و `bodyLimitMb: 80` مثل قبل کار می‌کند (آزمون‌های فعلی سبز).
4. هر صحنه تا 6 نامزد از دست‌کم 2 منبع نشان می‌دهد؛ هر نامزد مجوز و اعتبار دارد؛ نامزد با مجوز نامجاز هرگز نمی‌آید.
5. بعد از TTL و حذف پروژه فایل‌ها پاک می‌شوند (آزمون با ساعت جعلی).
6. سهمیه‌ی کاربر رد می‌کند؛ نام فایل کاربر در هیچ مسیر دیسک نیست.

#### وضعیت فاز 2 (۰.۴۰.۵۱)

ساخته شد: `packages/api/src/clip/footage/` (Wikimedia Commons، NASA، Internet Archive با فهرست سفید)، `wizard/stockSearch.ts` چندمنبعی، `wizard/upload.ts` (استریم، ffprobe، proxy، سهمیه، TTL)، `assetRef` در `scene.ts` و `deploy/remotion/src/storyboard.mjs`، حجم `clip-assets` در `docker-compose.yml`، `scripts/footage-probe.mjs`، `scripts/upload-probe.mjs` و رابط `Footage.tsx`. معیارهای 3، 4، 5 و 6 با آزمون و fake پوشش داده شد. معیار 1 و 2 با ffmpeg واقعی در sandbox اندازه‌گیری شد (پایین) ولی روی production نه.

یافته‌هایی که نقشه را عوض می‌کنند:
- **Commons و ویدیو:** بیشتر ویدیو‌های Wikimedia Commons webm هستند و فقط `video/mp4` پذیرفته می‌شود؛ پس برای Commons ویدیوی قابل استفاده کم است و عکس بیشتر می‌آید. تبدیل webm به proxy ممکن است ولی در این فاز اضافه نشد.
- **فهرست مجاز میزبان‌ها:** نشانی بندانگشتی Commons روی `thumb.wikimedia.org` است و باید در فهرست مجاز دانلود باشد (اضافه شد، کنار `upload.wikimedia.org`، `images-assets.nasa.gov` و `archive.org`).
- **انتخاب با `sourceIndex`:** `stock-pick` برای پیدا کردن آیتم، جست‌وجو را دوباره اجرا می‌کند و با `sourceIndex` همان جایگاه را برمی‌دارد. اگر نتیجهٔ منبع بین جست‌وجو و انتخاب عوض شود (منبع‌های زنده)، ممکن است آیتم دیگری برسد. نامزد انتخاب‌شده از روی `provider` و `query` بازسازی می‌شود، نه از روی یک شناسهٔ ثابت؛ برای پایدار شدن باید نتیجهٔ جست‌وجو چند دقیقه کش شود (انجام نشد).
- **حافظه:** هنگام استریم ۲۰۰ مگابایت از سرویس آپلود (با تبدیل جعلی) رشد RSS حداکثر حدود **85 مگابایت** بود و بین سه آپلود پشت‌سرهم ثابت ماند؛ در اجرای کامل با ffprobe و ffmpeg واقعی (شامل پردازش‌های فرزند) حدود **112 مگابایت**. پس معیار 100 مگابایت برای خود استریم برقرار است ولی برای کل اجرا با تبدیل از آن بالاتر است؛ روی production دوباره اندازه‌گیری شود.
- **ffmpeg:** به `Dockerfile` و `Dockerfile.multi` اضافه شد (`apk add ffmpeg`)، چون api خودش ffprobe و ffmpeg را اجرا می‌کند. sandbox بدون docker بود و ساخت image اجرا نشد.
- **اعتبار proxy:** پیش از ۰.۴۰.۵۱ ویدیوی انتخاب‌شده که به proxy (`assetRef`) تبدیل می‌شد اعتبار سازنده را از دست می‌داد؛ اکنون `credit` روی `assetRef` هم نگه داشته و در `MediaJob.credits` ثبت می‌شود و مجوز CC BY روی ویدیو چاپ می‌شود.
- **وضعیت config:** `GET config` فیلد `uploads` را هم می‌دهد تا رابط آپلود را وقتی خاموش است پنهان کند.

**OpenVoice و صدا:** مالک تأیید کرد که OpenVoice استفاده شود. این کار **فاز 3 (صداها)** است و در ۰.۴۰.۵۳ ساخته شد (بخش «وضعیت فاز 3»). هیچ صدای Piper با مجوز تأییدنشده (مثلاً gyro) در برنامه استفاده نمی‌شود تا مجوز آن مکتوب تأیید شود. مالک می‌گوید برای gyro، amir، ganji و magnoliasis مجوز دارد؛ این هنوز باید برای هر صدا جدا، مکتوب و با نشانی منبع ثبت شود (امروز فقط amir و ganji با دادهٔ CC0 در مخزن خود Piper تأیید شده‌اند؛ gyro «See URL» و magnoliasis بدون مجوز بود).

### فاز 3: ده صدای انتخاب‌شده

کارها:
- ضبط ده صدا طبق راهنما، ساخت مسیر A و B، آزمون شنیداری، `docs/saas/voices-listening-test-fa.md`.
- `packages/data-provider/src/clip.ts`: `gender`، `tone`، `age`، `sampleUrl` اختیاری در `clipVoiceSchema`، و (در صورت نیاز) `provider: 'elevenlabs' | 'selfhosted'`.
- `packages/api/src/clip/tts/` و `voices.ts`: ارائه‌دهندهٔ مستقیم ElevenLabs و ارائه‌دهندهٔ خودمیزبان (زنجیرهٔ Edge و OpenVoice) در صورت انتخاب B.
- `config/librechat.saas.yaml`: ده ردیف.
- `client/src/components/ClipWizard/Settings.tsx`: فیلتر جنسیت، لحن، سن و نمونه.
- `ownVoice.ts` بدون تغییر.

معیار پذیرش:
1. ده صدا در `/clip` با فیلتر درست فهرست می‌شوند (آزمون Jest فیلتر).
2. هر صدا نمونهٔ صوتی 8 تا 12 ثانیه‌ای دارد که پخش می‌شود.
3. هر صدا از آزمون شنیداری آستانه‌ها (MOS 3.8 و 4.0، غلط‌خوانی کمتر از 2 در 100) را گذرانده یا کنار گذاشته شده.
4. تولید صدای یک کلیپ 60 ثانیه‌ای با هر ارائه‌دهنده بدون خطا؛ هزینه ثبت و با برآورد `estimateUsdPerKChar` در 20٪ هم‌خوان.
5. صدای مالک بدون رضایت‌نامه‌ی کاربر؛ هیچ مسیر کلون برای کاربر سایت نیست (آزمون: هیچ route آپلود مرجع کلون جز `ownVoice` وجود ندارد).

### فاز 4: HyperFrames با قالب‌ها

کارها:
- `deploy/hyperframes/`: سرور (صف، توکن، `/health`، `/render`)، قالب‌های فهرست‌سفید برای خانواده‌هایی که فاز 1 تأیید کرد (typography، titlecards، data-charts، maps، steps-timeline، handdrawn، backgrounds، transitions، motion-atoms، captions-text، examples).
- `docker-compose.yml`: سرویس `hyperframes` با سقف‌ها و بدون شبکه؛ `.env.example` و `.env.coolify.example`.
- `packages/api/src/clip/`: `engine` در `scene.ts` و `jobs.ts`، مسیر ساخت `hyperframes`، شمای `props`، `packages/data-provider/src/clip.ts`: `hyperframes.*`.
- `packages/api/src/clip/wizard/`: برنامه‌ریز که از متن گفتار قالب و props پیشنهاد می‌دهد (مدل فقط شناسهٔ قالب و JSON می‌دهد).
- `client/src/components/ClipWizard/ModeCards.tsx`: کارت‌های «استوری‌بورد» و «افکت‌دار» بدون نام موتور.
- `docs/saas/clip-wizard-fa.md`: بخش HyperFrames؛ `CHANGELOG.md` و `VERSION`.

معیار پذیرش:
1. در حالت «افکت‌دار» و بدون هیچ فوتیج، متن فارسی 60 ثانیه‌ای به ویدیوی حرکتی (دست‌کم تایپوگرافی، نمودار، مرحله‌ها) تبدیل می‌شود که پیام را می‌رساند (بازبینی مالک روی 5 متن نمونه).
2. نام Remotion و HyperFrames در هیچ پاسخ API، متن UI، خطا و لاگ سمت کاربر نیست (grep آزمون).
3. با `clipTools.hyperframes.enabled: false` کارت پنهان است و کار‌های Remotion سالم‌اند.
4. قیمت کار HyperFrames و Remotion برای همان مدت و صحنه برابر است؛ خطای کارگر اعتبار را کامل برمی‌گرداند.
5. HTML دلخواه یا `props` نامعتبر 422 می‌گیرد و هرگز اجرا نمی‌شود؛ کانتینر بدون شبکه.
6. با 4 رندر هم‌زمان Remotion و 1 رندر HyperFrames، RAM هر cgroup از سقف خود نمی‌گذرد و `renderConcurrency` Remotion بدون تغییر است.
7. همهٔ آزمون‌های موجود کلیپ سبز و `themeDrift.spec.ts` عبور می‌کند.

#### وضعیت فاز 3 (۰.۴۰.۵۳)

**شکل ساخته‌شده با تصمیم مالک عوض شد:** به‌جای فایل‌های yaml و آزمون شنیداری بیرون از برنامه، یک ابزار **مخصوص ادمین در پنل بک‌آفیس «صداها»** ساخته شد. جریان تازه:

1. ادمین ضبط استودیو را با نام، زبان، جنسیت و (اختیاری) لحن و سن بالا می‌برد (`POST /api/admin/voices`، ضبط در `CLIP_VOICES_DIR`، فقط wav، mp3، m4a، ogg و webm؛ FLAC پذیرفته نمی‌شود).
2. «ساخت»: مسیر A (کلون ElevenLabs) و مسیر B (Piper با صدای پایهٔ `amir` یا `ganji` و تبدیل رنگ صدا با OpenVoice، روی CPU و در کانتینر جدا) به‌طور مستقل ساخته می‌شوند و برای هر کدام نمونهٔ ۸ تا ۱۲ ثانیه‌ای ذخیره می‌شود (به‌هزینهٔ پلتفرم). شکست یک مسیر مسیر دیگر را خراب نمی‌کند و با کد پایدار ثبت می‌شود.
3. ادمین دو نمونه را کنار هم می‌شنود، یک مسیر را انتخاب می‌کند و «منتشر» می‌زند. ویرایش، لغو انتشار و حذف هم دارد؛ همهٔ کارها در ثبت ممیزی می‌آیند (`clip_voice.*`).
4. صدای منتشرشده به فهرست صداهای ویزارد اضافه می‌شود (بدون نام موتور، `provider: 'studio'`)، با فیلتر جنسیت، لحن و سن و دکمهٔ نمونه، و مثل صداهای پولی دیگر از اعتبار کاربر کم می‌شود (`media.speech` لازم است).

**تغییر نسبت به طرح اولیه:** رابط `Settings.tsx` فیلتر دارد ولی صداهای yaml فقط اگر `gender/tone/age` داشته باشند فیلتر می‌شوند؛ گروهی که هیچ صدایی ندارد دیده نمی‌شود. صدای انتخاب‌شده با فیلتر از فهرست پنهان نمی‌شود. آزمون شنیداری حالا خود ادمین است (آستانه‌ها در [studio-voices-fa.md](./studio-voices-fa.md)).

نکته‌های رفتاری که باید بدانید:
- سرویس صداها مرجع گوینده را روی tmpfs نگه می‌دارد. بعد از راه‌اندازی دوبارهٔ کانتینر، `POST /v1/speak` با `404 reference_missing` جواب می‌دهد؛ api یک‌بار ضبط ذخیره‌شده را دوباره بالا می‌برد و همان درخواست را یک‌بار تکرار می‌کند (هم برای نمونه و هم برای روایت کلیپ واقعی). اگر باز هم شکست خورد، خطا بیرون می‌آید.
- سرویس صداها فقط فارسی را می‌خواند. ساخت مسیر B برای صدای انگلیسی با کد `unsupported_lang` شکست می‌خورد و پنل پیام روشن و محلی‌شده نشان می‌دهد؛ مسیر A همچنان کار می‌کند.
- صدای منتشرشده در لحظهٔ اجرا دوباره از پایگاه‌داده خوانده می‌شود: صدای لغو انتشار یا حذف‌شده حتی در کار صف‌شده هم حرف نمی‌زند.
- فقط وب‌زبان (ویزارد) صداهای استودیو را می‌بیند؛ ابزار چت آن‌ها را نمی‌بیند.

آنچه **بررسی شد** (آزمون با ساختگی‌ها): آزمون‌های `packages/api/src/clip` (از جمله `studio/*.spec.ts`، `wizard/sampleStudio.spec.ts`، `narration.studio.spec.ts`)، `data-schemas` (`clipStudioVoice.spec.ts`)، مسیر `api/server/routes/admin/voices.test.js`، پنل (`Admin/Voices`)، فیلتر ویزارد (`ClipWizard/__tests__/VoiceFilters.spec.tsx`) و آزمون‌های پایتون `deploy/voices` و `deploy/piper`. خط فرمان Piper 1.9.1 با مدل واقعی `amir` اجرا شد و صدا داد.

آنچه **اجرا نشد** (فقط روی production): تماس زندهٔ ElevenLabs (کلید نبود)؛ تبدیل واقعی OpenVoice (کیفیت، زمان CPU و حافظهٔ سقف ۱۶g اندازه‌گیری نشد)؛ `docker build` و `docker compose up` برای `voices` و `piper` (docker نبود)؛ بررسی `docker inspect` شبکهٔ داخلی؛ ظاهر پنل و فیلتر در مرورگر؛ بررسی حقوقی مجوز GPL بستهٔ `piper-tts` برای کانتینر جدا (فقط در `deploy/piper/LICENSES.md` ثبت شده)؛ مجوز مکتوب صداهای غیر از `amir` و `ganji` (استفاده نمی‌شوند).

#### وضعیت فاز 4 (۰.۴۰.۵۲)

ساخته شد: کارگر `deploy/hyperframes/src/server.mjs` (صف، توکن، `/health`، `/status`، `/logs`، ثبت و پیگیری و دانلود و لغو کار، کلید یکتایی، سقف زمان، کشتن گروه پردازه)، ۱۹ قالب فارسی و راست‌به‌چپ که هر ۱۲ خانوادهٔ فاز 4 را پوشش می‌دهند (فهرست و نتیجهٔ هر قالب در `clip-wizard-fa.md`)، سرویس `hyperframes` در `docker-compose.yml` روی شبکهٔ داخلی `effects`، `clipTools.hyperframes` با آزمون، `engine` روی کار و قرارداد، کلاینت کارگر و توزیع در `jobs.ts`، برنامه‌ریز `wizard/planner.ts` و مسیر `POST /api/clip/wizard/effects`، کارت‌های حالت (`ModeCards.tsx`) و مرحلهٔ حرکت صحنه‌ها (`Effects.tsx`).

معیارهای پذیرش:

| # | نتیجه | شواهد و حد اعتبار |
| --- | --- | --- |
| 1 | **عبور در sandbox، با برنامهٔ دستی** | پنج متن فارسی ۵۷ تا ۶۰٫۵ ثانیه‌ای، هر کدام با تایپوگرافی، نمودار یا شمارنده و مرحله‌ها، از راه `POST /jobs` واقعی رندر شدند (۳۱ تا ۳۴ ثانیه هر کدام، ۸ هسته). برنامهٔ صحنه‌ها را مدل ننوشت (کلید نبود)؛ برنامه‌ریز فقط با پاسخ ساختگی مدل آزموده شد. بازبینی مالک لازم است |
| 2 | **عبور** | `effects.spec.ts`: هیچ رشتهٔ `com_clip*` در هیچ زبان، کد قابل‌نمایش `ClipWizard`، کد خطای ویزارد یا کار، و پاسخ‌های `config` و `render` نام موتور ندارند؛ مرحله‌های کارگر همان مرحله‌های شناخته‌شدهٔ کارت‌اند |
| 3 | **عبور** | `wizard/effects.spec.ts` (پنهان شدن با `enabled: false`، فهرست خالی یا نبودِ کارگر؛ ساخت استوری‌بورد سالم می‌ماند) و `Effects.spec.tsx` (کارت پنهان؛ انتخاب قدیمی به استوری‌بورد برمی‌گردد) |
| 4 | **عبور** | برآورد استوری‌بورد و افکت‌دار برای همان صحنه‌ها و صدا برابر است؛ شکست کارگر در کار افکت‌دار کل شارژ صدا را برمی‌گرداند (`jobsEffects.spec.ts`) |
| 5 | **۴۲۲: عبور؛ بدون شبکه: نیمه** | HTML دلخواه، فیلد `html`، قالب ناشناس، props با markup یا نشانی در api و کارگر `422` می‌گیرند و هیچ رندری شروع نمی‌شود. اجرای واقعی در `network_mode: none` یا شبکهٔ `internal` ممکن نشد (نه docker، نه namespace شبکه). به‌جایش `scripts/netwatch.mjs` سوکت‌های درخت پردازهٔ رندر را هر ۲۵ میلی‌ثانیه خواند: رندر قالب‌ها هیچ اتصال غیر loopback نداشت و گروه کنترل (یک `fetch` بیرونی، و یک قالب آزمایشی با تصویر بیرونی) گرفته شد |
| 6 | **پیکربندی: عبور؛ اندازه‌گیری: اجرا نشد** | `renderConcurrency` و `REMOTION_MAX_CONCURRENT` دست نخوردند؛ سقف `cpus` و `memory` جدا برای `hyperframes` تعریف شد. اندازه‌گیری RAM با ۴ رندر Remotion و ۱ رندر HyperFrames فقط روی سرور ممکن است |
| 7 | **عبور** | همهٔ آزمون‌های `packages/api/src/clip` (از جمله `themeDrift.spec.ts`)، آزمون‌های `deploy/remotion` و `deploy/hyperframes` سبز |

یافته‌هایی که فازهای بعد را عوض می‌کنند:

- **صدای رایگان به Remotion وابسته است.** کارگر افکت شبکه ندارد، پس Edge را api از مسیر `POST /tts-sample` کارگر Remotion (۳۰۰ نویسه در هر تکه) می‌گیرد. زمان‌بندی کلمه‌ها تقریبی و متناسب با طول کلمه است (مرز کلمهٔ Edge به این مسیر نمی‌رسد). برای کپشن روی ویدیو (فاز 5، خطای کمتر از ۱۵۰ میلی‌ثانیه) مسیری لازم است که مرز کلمه‌ها را هم بدهد.
- **`PRODUCER_RESTRICT_PAGE_NETWORK` شبکه را نمی‌بندد**؛ فقط نشانی‌های خصوصی را رد می‌کند. متغیرهای `http_proxy`/`all_proxy` هم جلوی دریافت تصویر بیرونی را نگرفتند. تنها مانع، شبکهٔ کانتینر است؛ پس بررسی `docker inspect` بعد از استقرار ضروری است.
- **CLI در اولین اجرا تله‌متری، بررسی به‌روزرسانی و نصب خودکار دارد.** کارگر همه را با متغیر محیطی خاموش می‌کند و مرورگر (chrome-headless-shell 158) هنگام build در image گذاشته می‌شود.
- **هر صحنه حدود ۴ ثانیه هزینهٔ ثابت دارد** (راه‌اندازی Chrome)، فارغ از طولش؛ کلیپ ۶۰ ثانیه‌ای هفت‌صحنه‌ای حدود ۳۰ ثانیه در sandbox. صحنهٔ بیشتر یعنی زمان بیشتر، نه ثانیهٔ بیشتر.
- **پیش‌نمایش فریم‌ها در این حالت نیست.** مسیر `stills` فقط در Remotion است؛ اگر لازم شد کارگر افکت می‌تواند یک فریم هر صحنه را با `--start/--end` بدهد.
- **کار استوری‌بورد با شکست کارگر شارژ صدا را نگه می‌دارد** (قاعدهٔ قبلی)، ولی کار افکت‌دار برمی‌گرداند. مالک تصمیم بگیرد که قاعدهٔ استوری‌بورد هم یکی شود یا نه.

### نقشهٔ ۳۷ بلوک audit به قالبها (۰.۴۰.۷۰)

هر ۳۷ بلوک `upstream-audit.json` (کامیت `2c9e16fa2e29`) از قبل در `upstream` یکی از ۱۹ قالب آمده است. قالب تازه یا بلوک کنارگذاشتهشده نیست؛ آزمون `catalog.test.mjs` این را نگه میدارد.

| بلوک | قالب | وضعیت |
| --- | --- | --- |
| `animated-bar-chart` | `bar-chart` | پوششدادهشده |
| `aurora` | `gradient-message` | پوششدادهشده |
| `badge-pop` | `keywords` | پوششدادهشده |
| `bar-chart-race` | `bar-race` | پوششدادهشده |
| `beat-timeline` | `timeline` | پوششدادهشده |
| `blob` | `gradient-message` | پوششدادهشده |
| `caption-pill-karaoke` | `kinetic-captions` | پوششدادهشده |
| `caption-weight-shift` | `kinetic-captions` | پوششدادهشده |
| `chart-story` | `line-chart` | پوششدادهشده |
| `conic-progress-ring` | `donut-chart` | پوششدادهشده |
| `count-up` | `counter` | پوششدادهشده |
| `cta-close` | `end-card` | پوششدادهشده |
| `cta-lockup` | `end-card` | پوششدادهشده |
| `data-chart` | `bar-chart`, `donut-chart` | پوششدادهشده |
| `directional-wipe` | `wipe` | پوششدادهشده |
| `flowchart-vertical` | `steps` | پوششدادهشده |
| `flowing-gradient` | `gradient-message` | پوششدادهشده |
| `hw-box-label` | `marker-note` | پوششدادهشده |
| `hw-callout-circle` | `marker-note` | پوششدادهشده |
| `hw-underline` | `marker-note` | پوششدادهشده |
| `line-by-line-slide` | `quote` | پوششدادهشده |
| `lt-clean-bar` | `lower-third` | پوششدادهشده |
| `lt-side-rule` | `lower-third` | پوششدادهشده |
| `marker-checklist-card` | `steps` | پوششدادهشده |
| `mesh-gradient` | `gradient-message` | پوششدادهشده |
| `mk-line-graph` | `line-chart` | پوششدادهشده |
| `mk-progress-stat` | `counter` | پوششدادهشده |
| `nyt-graph` | `fact-sheet` | پوششدادهشده |
| `onboarding-stepper-flow` | `steps` | پوششدادهشده |
| `per-word-rise` | `kinetic-title` | پوششدادهشده |
| `spring-pop` | `keywords` | پوششدادهشده |
| `staggered-fade-up` | `kinetic-title` | پوششدادهشده |
| `state-chip-rail` | `timeline` | پوششدادهشده |
| `success-check` | `keywords` | پوششدادهشده |
| `titlecard-calm` | `title-card` | پوششدادهشده |
| `transitions-push` | `wipe` | پوششدادهشده |
| `world-map` | `world-map` | پوششدادهشده |

### فاز 5: بقیه

کارها: قالب‌های نیازمند فوتیج، به‌ویژه **کپشن متحرک روی ویدیوی کاربر** (`hf-captions-video`، ورودی از آپلود فاز 2 و زمان‌بندی کلمه)؛ `hf-code`، `hf-ui-mock` (پس از بازبینی علامت تجاری)، `hf-3d-product`، `hf-carousels`، `hf-explainer-styles`، `hf-flat-explainer`، `hf-site-intro`، `hf-pr-docs`، `hf-slides`، `hf-lottie-svg`.

معیار پذیرش: هر قالب جدید قبل از ورود به فهرست مجاز: (1) رندر فارسی/RTL طبق معیارهای فاز 1، (2) زمان رندر زیر سقف، (3) آزمون `props`، (4) `needsFootage` درست در کاتالوگ. کپشن روی ویدیو: 3 کلیپ آزمایشی با کلمات هم‌زمان با صدا (خطای زمان‌بندی کمتر از 150 میلی‌ثانیه) و حروف متصل.

## آنچه تأیید نشد

- زمان رندر و پایداری HyperFrames روی این سرور (اندازه‌گیری نشد). فاز 1 و فاز 4 فقط در sandbox 8 هسته‌ای اندازه گرفتند: ۱۹ قالب فاز 4، هر کدام ۸ ثانیه، ۳٫۶ تا ۷٫۱ ثانیه؛ کلیپ ۶۰ ثانیه‌ای ۳۱ تا ۳۴ ثانیه. WebGL و شیدر اندازه گرفته نشد (هیچ قالب فاز 4 از آن استفاده نمی‌کند).
- ساخت `deploy/hyperframes/Dockerfile` و رندر در کانتینر بدون شبکه (شبکهٔ `internal` در compose) اجرا نشد: در sandbox نه docker بود نه namespace شبکه. فقط نبودِ اتصال بیرونی در رندر محلی با `scripts/netwatch.mjs` دیده شد. Dockerfile حالا Chromium دبیان را نصب نمی‌کند و chrome-headless-shell خود CLI را هنگام build می‌گیرد؛ این build آزموده نشد.
- این‌که Coolify شبکهٔ خودش را به سرویس `hyperframes` هم وصل می‌کند یا نه (اگر بکند، کانتینر راه بیرون دارد).
- اندازه‌گیری RAM هر cgroup با ۴ رندر هم‌زمان Remotion و ۱ رندر HyperFrames (معیار 6 فاز 4).
- برنامه‌ریزی صحنه‌ها با مدل واقعی (فقط با پاسخ ساختگی آزموده شد؛ کلید OpenRouter در sandbox نبود) و کیفیت انتخاب‌های مدل.
- ظاهر کارت‌ها و مرحلهٔ «حرکت هر صحنه» در مرورگر (فقط Jest).
- رندر فارسی خود بلوک‌های رجیستری بدون بازنویسی (قالب‌های فاز 4 بازنویسی شده‌اند؛ بلوک اصلی رجیستری با متن فارسی رندر نشد).
- بررسی چشمی مالک روی خروجی قالب‌ها و پنج کلیپ نمونه (من فریم‌ها را دیدم؛ تصویر مرجع نبود).
- پذیرش `voice_id` سفارشی ElevenLabs در OpenRouter (اسکریپت آماده، بدون کلید اجرا نشد).
- فاز 3 (۰.۴۰.۵۳): تماس زندهٔ ElevenLabs، تبدیل واقعی OpenVoice، ساخت image و اجرای کانتینرهای `voices` و `piper`، ایزوله بودن شبکه، و ظاهر پنل «صداها» و فیلتر ویزارد در مرورگر اجرا نشد (جزئیات در «وضعیت فاز 3»).
- کیفیت هر مسیر B و A (فقط با آزمون شنیداری؛ فقط سنجهٔ جانبی Whisper گرفته شد). Fish Speech فارسی هنوز تأیید نشده؛ فارسی Piper تأیید شد.
- مجوز صدای `gyro` در Piper («See URL») و پیامد GPL-3 بستهٔ `piper-tts` برای سرویس سمت سرور. مالک می‌گوید برای gyro، amir، ganji و magnoliasis مجوز دارد؛ تا مجوز هر صدا مکتوب تأیید و ثبت نشود، صدای بدون مجوز تأییدشده استفاده نمی‌شود (فاز 3).
- OpenVoice با صدای واقعی مالک (فقط با مرجع جایگزین اجرا شد). استفاده از OpenVoice را مالک تأیید کرده؛ ساخت آن کار فاز 3 است.
- شرایط کامل خدمت ElevenLabs و کلید رایگان Coverr.

تأیید شده در فاز 1: طبقه‌بندی `needsFootage` تک‌تک 456 شناسه از روی HTML (جز اختلاف‌های بالا)؛ سه شناسه نقشه (`chromatic-aberration`، `path-tracing`، `avatar-presenter`) در رجیستری نیستند.
- مقدار واقعی `maxConcurrent` در production (yaml 2، گفتهٔ مالک 4).
- وجود ClamAV در استقرار.
- صفحهٔ سایت hyperframes.heygen.com (کاتالوگ آنلاین) مستقیم خوانده نشد؛ فهرست از `registry/registry.json` و README و مستندات مخزن (حالت main) گرفته شد.
- قیمت‌های ElevenLabs در لحظهٔ خواندن صحیح بود ولی عوض می‌شود.

### فاز 2 (۰.۴۰.۵۱): آنچه فقط روی production بررسی می‌شود

- کلید‌های Pexels، Unsplash و Pixabay: فقط روی production هستند و در این sandbox بررسی نشدند. اجرا: `node scripts/footage-probe.mjs "sea waves"` با آن کلید‌ها (Wikimedia، NASA و Openverse بدون کلید در sandbox زنده اجرا و تأیید شدند).
- جریان manifest دارایی NASA و جریان metadata و دانلود Internet Archive فقط با fixture آزموده شدند، نه با سرویس واقعی (آرشیو تا مجموعه‌ای در `footage.archiveCollections` نباشد خاموش است).
- رندر واقعی فایل 200 مگابایتی و 180 ثانیه‌ای با `assetRef` روی worker با cgroup حدود 8 گیگابایت و حجم مشترک `clip-assets` (در sandbox فقط تبدیل ffmpeg و رد 181 ثانیه و 201 مگابایت اندازه گرفته شد). `node scripts/upload-probe.mjs` را روی production اجرا کنید.
- ClamAV: وجودش در استقرار تأیید نشد؛ آپلود بدون ویروس‌یابی کار می‌کند.
- بررسی حقوقی CC BY-SA برای ویدیوی ساخته‌شده (شرط Share-Alike).
- ظاهر `Footage.tsx` در مرورگر (فقط Jest).
- ساخت `docker build` با ffmpeg تازه (docker در sandbox نبود).

## جدا بودن دو موتور (۰.۴۰.۷۲)

دو موتور دو مسیر مستقل هستند و فقط از یک در رد می‌شوند: `packages/api/src/clip/engines.ts`.

| | استوری‌بورد (Remotion) | افکت‌دار (HyperFrames) |
| --- | --- | --- |
| کارگر | `deploy/remotion` | `deploy/hyperframes` |
| بلوک تنظیم | `clipTools` (`renderTimeoutSec`، تصویر، استوک، نریشن) | `clipTools.hyperframes` (`enabled`، `templates`، `timeoutSec`) |
| متغیر محیطی | `REMOTION_SERVICE_URL/TOKEN` | `HYPERFRAMES_SERVICE_URL/TOKEN` |
| کد api | `clip/scene.ts`، `images.ts`، `stock.ts`، `narration.ts` | `clip/effects/*`، `clip/wizard/planner.ts` |
| حالت در API | `buildMode`/`settings.mode` برابر `storyboard` یا نبود | `effects` |
| کار (job) | `request.engine` نبود یا `remotion` | `request.engine === 'hyperframes'` |
| قاعدهٔ بازپرداخت | فقط `narration_failed` و `image_failed` | فهرست `EFFECTS_REFUNDABLE` |

نقطهٔ انتخاب موتور (کوچک و تک‌جا):
- `buildModeOf(x)`: هر مقدار نبود، ناشناخته یا حذف‌شده (`quick`) را `storyboard` می‌خواند. پروژه‌ها و کلاینت‌های قدیمی خراب نمی‌شوند.
- `resolveBuildEngine(mode, config, env)`: برای `effects` سه چیز لازم است (کلید `enabled`، دست‌کم یک قالب، آدرس و توکن کارگر). اگر نباشد جواب `{ ok: false }` است و `draft` و `render` هر دو `unavailable` برمی‌گردانند. **جایگزین بی‌صدا با استوری‌بورد نیست.** استوری‌بورد هرگز با تنظیم افکت‌دار بسته نمی‌شود.
- `engineOf(job)` و `refundableFailure(engine, code)`: همان قاعدهٔ قبلی کارها، حالا کنار هم و با آزمون جدا (`engines.spec.ts`).
- کلاینت: `useClipBuildMode.ts` تنها جایی است که حالت مؤثر را می‌خواند؛ «افکت‌دار» فقط وقتی `config.effects.enabled` خاموش است استوری‌بورد حساب می‌شود (کارت پنهان است و پروژهٔ قدیمی باید باز شود). `ModeCards.tsx` فقط حالت را می‌گذارد و دیگر هیچ پیش‌فرضی پر نمی‌کند.
- `wizard/effect.ts` که در واقع قاعدهٔ تصویر بود `wizard/images.ts` شد تا با `effects/` اشتباه نشود (فقط جابه‌جایی).

آنچه هنوز مشترک است و عمداً ماند: اجرای کار (`createClipJobRunner` در `jobs.ts` برای هر دو، با `engineOf` در `submit` و `step`)، قرارداد `ClipRequest`، صف و اعتبار. جدا کردن اجراکنندهٔ کار از هم بازنویسی است و در این تغییر نیامد.

از نسخهٔ ۰٫۴۰٫۷۴ فونت وزیرمتن (با فایل OFL) و موسیقی در پوشهٔ مشترک `deploy/clip-assets` هستند و هر دو Dockerfile از همان کپی می‌کنند؛ هیچ ایمیجی از پوشهٔ موتور دیگر چیزی برنمی‌دارد. ایمیج استوری‌بورد هم از ریشهٔ مخزن ساخته می‌شود (`context: .` در compose) و فایل‌ها را در همان مسیر قبلی `public/fonts` و `public/music` می‌گذارد، پس رندر تغییری نمی‌بیند. آزمون `test/isolation.test.mjs` در هر دو موتور و بررسی `verify:prod` اگر یکی از Dockerfileها از پوشهٔ موتور دیگر کپی کند شکست می‌خورند. آزمون‌های هر موتور جدا اجرا می‌شوند: `node --test test/*.test.mjs` در `deploy/remotion` یا `deploy/hyperframes` و در api `jobs.spec.ts` (استوری‌بورد) و `jobsEffects.spec.ts` (افکت‌دار).
