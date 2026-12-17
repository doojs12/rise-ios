# Rise — جاهزية App Store

> آخر فحص: 2026-12-17. هذه القائمة تجهّز ما يمكن داخل الكود والإعدادات، لكنها
> **لا تضمن قبول أبل**. القبول قرار مراجعة أبل، وفيه بنود حرجة (P0) تحتاج
> حساب مطوّر وقرارات منتج قبل أي رفع.

## ما تم تطبيقه في المشروع ✅

- **Info.plist**: لغة التطوير والتوطين عربي (`ar`) + إنجليزي،
  `CFBundleDisplayName = Rise`، إزالة `armv7` القديمة،
  `ITSAppUsesNonExemptEncryption = false` (لا تشفير خاص؛ فقط HTTPS القياسي —
  المحرك يكشف المقاطع المشفرة ويرفضها، لا يشفّر شيئًا)، اتجاه الآيفون عمودي
  فقط، والآيباد كل الاتجاهات (لازم مع تعدد المهام).
- **لا Purpose Strings**: اختيار الملف عبر منتقي المستندات (`fileImporter`)
  والمشاركة لا يحتاجان إذنًا، والتطبيق لا يستخدم كاميرا/صور/مايك/موقع،
  فلم تُضف أي نصوص إذن غير حقيقية.
- **PrivacyInfo.xcprivacy** أُضيف وأُدخل في موارد Xcode: لا تتبّع، والبيانات
  المجموعة فعليًا مرتبطة بالحساب لغرض وظيفة التطبيق (بريد، اسم، معرّف مستخدم،
  سجل شراء، تفاعل مع المنتج = خصم النقاط/حجم الملف/الطريقة)، وسبب استخدام
  `UserDefaults` ‏(CA92.1) لحفظ «الأخيرة» على الجهاز فقط.
- **أيقونة كاملة المقاسات** (آيفون + آيباد + 1024 تسويقية) مولّدة من
  `resources/icon.png`، بدون شفافية.
- **LaunchScreen نظيفة**: شعار متمركز `aspectFit` على خلفية داكنة مطابقة
  `#100a0d` بدل قصّ الشعار بـ`aspectFill`.
- **روابط قانونية داخل التطبيق** في صفحة الدخول (`www/native.html`):
  الخصوصية `https://risehd.pages.dev/privacy`، الشروط
  `https://risehd.pages.dev/terms`، الدعم/الدليل `https://risehd.pages.dev/guide`
  (تم التحقق أنها حية).
- **حذف الحساب**: أُضيفت `RiseNative.deleteAccount()` في
  `www/assets/native-bridge.js` تستدعي RPC الخادم الموجود `delete_my_account`
  (نفس ما يستخدمه الموقع) ثم تسجّل الخروج وتبعث حدث `accountDeleted`.
  **يبقى ربط زر «حذف الحساب» في واجهة SwiftUI** (تبويب حسابي) مع خطوة تأكيد.

---

## فجوات حرجة قبل الرفع (P0) 🔴

### 1. حساب مطوّر أبل والتوقيع
- اشتراك Apple Developer ‏(99$/سنة)، التحقق من الهوية، تسجيل Bundle ID
  ‏`com.risehd.app`، شهادات/Provisioning، إنشاء سجل التطبيق في App Store Connect.
- البناء الحالي في GitHub Actions **غير موقّع**؛ الرفع يحتاج بناء Archive موقّع
  ورفعه بـTransporter/Xcode/CI مع مفاتيح App Store Connect API.
- إن بقي أي بيع مدفوع: اتفاقيات Paid Apps + بيانات ضريبية وبنكية في ASC.

### 2. تسجيل Google يستلزم Sign in with Apple — بند 4.8
التطبيق يعرض «المتابعة عبر Google»، وأبل تفرض خيار دخول مكافئًا بخصوصية
أعلى، عمليًا **Sign in with Apple**. الخياران:
- **(أ)** إضافة Sign in with Apple: قدرة (entitlement)
  `com.apple.developer.applesignin`، إعداد مزوّد Apple في Supabase
  (Services ID + مفتاح .p8 + Team ID)، وزر أصلي في الواجهة.
- **(ب)** إزالة Google من التطبيق والإبقاء على رابط البريد فقط (نظام دخول
  خاص، لا يفعّل 4.8).
- ⚠️ تقنيًا أيضًا: OAuth داخل `WKWebView` مدمج قد تحظره Google
  ‏(`disallowed_useragent`)، ورابط البريد السحري يعيد التوجيه إلى
  `capacitor://localhost/...` وقد لا يفتح التطبيق من البريد. **اختبر الدخول
  فعليًا على جهاز**؛ الحل السليم غالبًا `ASWebAuthenticationSession` مع
  مخطط إعادة توجيه خاص مسجّل في Supabase (Redirect URLs) وInfo.plist.

### 3. بيع النقاط/الاشتراك خارج IAP — بندا 3.1.1 و3.1.3
النقاط والخطط المدفوعة تُباع على الموقع. داخل التطبيق حاليًا لا توجد واجهة
شراء، لكن مزايا مدفوعة مشتراة خارجيًا تُستخدم داخله. أبل قد ترفض هذا ما لم
تتوفر نفس المشتريات عبر **StoreKit IAP** (3.1.3ب)، وأي فتح مزايا رقمية
داخل التطبيق يجب أن يكون بـIAP (3.1.1). الخياران:
- **(أ)** تنفيذ StoreKit: منتجات نقاط (مستهلكة) و/أو اشتراكات، تحقق خادمي من
  الإيصالات (App Store Server API/Notifications) وربطها برصيد Supabase،
  زر «استعادة المشتريات»، روابط خصوصية/شروط قرب الشراء، وإفصاحات الاشتراك
  المتجدد (السعر/المدة/الإلغاء) إن وجد اشتراك.
- **(ب)** جعل نسخة iOS مجانية فقط: نقاط أسبوعية مجانية، دون مزايا خطط مدفوعة
  ودون أي ذكر/رابط/زر لشراء خارجي داخل التطبيق (توجيه الشراء الخارجي
  «anti-steering» مرفوض عمومًا؛ الاستثناءات إقليمية ومتغيرة، لا تعتمد عليها
  دون مراجعة حديثة).
- لا تضع روابط دفع الموقع داخل التطبيق في أي حال.

### 4. حذف الحساب داخل الواجهة — بند 5.1.1(v)
- الجسر جاهز (أعلاه)؛ يلزم زر واضح في «حسابي» + تأكيد + رسالة نجاح.
- اختبر `delete_my_account` بحساب تجريبي قابل للتلف: تأكد أنه يحذف بيانات
  الملف/النقاط **ومستخدم المصادقة نفسه** (auth user) لا صف الملف فقط، وأن
  الدخول بنفس البريد بعدها ينشئ حسابًا جديدًا نظيفًا.
- إن وجد اشتراك IAP لاحقًا: الحذف لا يلغي اشتراك أبل؛ وضّح ذلك للمستخدم.

### 5. صفحات الخصوصية/الشروط/الدعم الحية
- الصفحتان الحيتان تحملان حرفيًا نص **«Template — have it reviewed»**؛
  إزالته وتحديث المحتوى قبل الرفع إلزامي عمليًا (مراجع قد يرفض).
- المحتوى ناقص: بريد تواصل فعلي (إعداد `supportEmail` فارغ)، حذف الحساب
  وطريقته، الاحتفاظ بالبيانات، معالجو البيانات (Supabase/Google)، النقاط
  والاسترداد وIAP إن اعتُمد، ونسخة عربية (جمهور التطبيق عربي).
- رابط الدعم في ASC يجب أن يصل لصفحة فيها وسيلة تواصل حقيقية، لا دليلًا فقط.

### 6. تنظيف حزمة التطبيق (4.2 / 2.1)
- `cap sync` ينسخ `www` كاملًا داخل IPA، بما فيه `admin.html` و`shop.html`
  وصفحات دفع الموقع غير المستخدمة في التطبيق. قبل بناء المتجر: قصّر `www`
  على ملفات التطبيق الأصلي فقط (`native.html` وأصوله) أو خطوة بناء تستبعد
  الباقي، ثم أعد الاختبار كاملًا.
- التطبيق الأصلي بواجهة SwiftUI ومعالجة على الجهاز وظيفة حقيقية (ليس مجرد
  موقع مغلّف)؛ أبرز ذلك في ملاحظات المراجعة واللقطات.

### 7. حساب مراجعة وحالة الخادم (2.1)
- حساب تجريبي للمراجع (بريد+طريقة دخول تعمل دون Google شخصي) فيه نقاط
  كافية، مكتوب في ملاحظات المراجعة، ويبقى فعالًا طوال المراجعة.
- الخادم (Supabase خطة مجانية) يجب أن يكون مستيقظًا وسريعًا وقت المراجعة؛
  أي توقف/صيانة = رفض 2.1. راقب حدود الخطة المجانية.
- كل زر ومسار يجب أن يعمل: اختيار مقطع، تحليل، معالجة، حفظ/مشاركة،
  رابط TikTok Studio الخارجي، الدخول، حذف الحساب.

---

## بيانات المتجر المقترحة (App Store Connect)

| الحقل | القيمة المقترحة |
|---|---|
| الاسم (≤30) | `Rise – جودة المقاطع` (العربي) / `Rise – Video Quality` (الإنجليزي) |
| العنوان الفرعي (≤30) | `جهّز مقطعك بجودة كاملة` / `Full-quality video prep` |
| الفئة الأساسية | Photo & Video |
| الفئة الثانوية | Utilities |
| التصنيف العمري | متوقع **4+** (لا محتوى اعتراضي/قمار/محتوى مستخدم منشور)؛ أجب استبيان أبل بصدق، النتيجة النهائية منه |
| رابط الخصوصية | `https://risehd.pages.dev/privacy` |
| رابط الدعم | صفحة دعم فيها بريد تواصل (انظر P0-5) |
| رابط التسويق (اختياري) | `https://risehd.pages.dev` |
| حقوق النشر | `© 2026 Rise` (أو الاسم القانوني للمالك) |
| السعر | مجاني (المشتريات الداخلية إن اعتُمدت IAP تُعرّف منفصلة) |

⚠️ **علامات تجارية**: لا تضع TikTok في الاسم/العنوان الفرعي/الكلمات
المفتاحية. في الوصف يمكن ذكر التوافق بصياغة وصفية مع إخلاء: «Rise غير تابع
لـTikTok». لا تستخدم شعاراتهم في اللقطات.

### الكلمات المفتاحية (≤100 حرف لكل لغة)
- عربي: `فيديو,مقاطع,جودة,4K,120fps,60fps,رفع,تحسين,تصدير,مونتاج,صناع محتوى`
- إنجليزي: `video,quality,4k,120fps,60fps,upload,export,creator,mp4,optimizer,bitrate`

### نص ترويجي (≤170 حرفًا، قابل للتعديل دون مراجعة)
- عربي: «مقطعك يفقد جودته عند الرفع؟ جهّزه على جهازك بجودته الأصلية حتى 4K و120fps، دون إعادة ترميز، ثم ارفعه بثقة.»
- إنجليزي: "Losing quality on upload? Prep your video on-device at its original quality, up to 4K/120fps, with no re-encoding."

### الوصف العربي المقترح
```
Rise يجهّز مقطعك للرفع بجودته الأصلية — دون أن يضغطه أو يعيد ترميزه.

ليش تفقد مقاطعك جودتها؟ منصات النشر تعيد ضغط الملفات التي لا تطابق مواصفاتها، فتخسر الحدة والنعومة. محرك Prism في Rise يعيد بناء بنية ملف MP4 على جهازك نفسه، بحيث تُنسخ الصورة والصوت كما هي تمامًا، ويصل الملف للمنصة بالصيغة التي تحفظ جودته.

المزايا:
• معالجة كاملة على الجهاز — مقطعك لا يُرفع إلى خوادمنا أبدًا
• دعم حتى 4K و120fps
• وضعا جودة: جودة عالية ونعومة 120
• تحليل فوري للمقطع قبل المعالجة: الدقة، الإطارات، البتريت، والتكلفة بالنقاط
• نقاط مجانية تتجدد كل أسبوع
• دليل خطوات الحفظ والرفع الصحيح من TikTok Studio
• واجهة عربية كاملة بأسلوب Liquid Glass

ملاحظة: Rise أداة تجهيز ملفات مستقلة وغير تابعة لـTikTok، ولا يضمن نتائج انتشار أو كيفية معالجة أي منصة لرفعك. تحتاج حسابًا مجانيًا للنقاط الأسبوعية.
```

### الوصف الإنجليزي المقترح
```
Rise prepares your video for upload at its original quality — without compressing or re-encoding it.

Why do uploads lose quality? Platforms re-compress files that don't match their specs, costing you sharpness and smoothness. Rise's Prism Engine rebuilds your MP4's structure right on your device, copying picture and audio untouched, so the file reaches the platform in the form that keeps its quality.

Features:
• Fully on-device processing — your video is never uploaded to our servers
• Up to 4K and 120fps
• Two modes: High Quality and 120 Smoothness
• Instant analysis before processing: resolution, frame rate, bitrate, and credit cost
• Free credits refreshed every week
• Step-by-step guide for saving and uploading correctly via TikTok Studio
• Full Arabic interface with a Liquid Glass design

Note: Rise is an independent file-preparation tool, not affiliated with TikTok, and does not guarantee reach or how any platform processes your upload. A free account is required for weekly credits.
```

## ملصقات الخصوصية في ASC (مطابقة لـPrivacyInfo.xcprivacy)

- **التتبع**: لا. لا IDFA، لا إعلانات، لا SDK تحليلات.
- **بيانات مرتبطة بهويتك** (كلها لغرض «وظيفة التطبيق»):
  البريد الإلكتروني، الاسم، معرّف المستخدم، سجل الشراء، تفاعل المنتج.
- **لا تُجمع**: المقطع نفسه (معالجة على الجهاز)، الموقع، جهات الاتصال،
  الصور، بيانات الصحة، معرّفات الجهاز الإعلانية.
- إن فُعّلت تقارير أخطاء (`log_client`) داخل التطبيق لاحقًا أو أُضيف
  تحليلات/IAP/Sign in with Apple: حدّث الملصقات والمانيفست معًا.

## اللقطات المطلوبة

- **آيفون 6.9" ‏1320×2868** (إلزامية عمليًا، تُصغّر لبقية المقاسات):
  3–5 لقطات: الرئيسية، اختيار/تحليل مقطع، خيارات الجودة، نتيجة المعالجة،
  حسابي/النقاط. نصوص عربية قصيرة فوق اللقطات اختيارية.
- **آيباد 13" ‏2064×2752**: لازمة فقط إن بقي التطبيق Universal
  ‏(`TARGETED_DEVICE_FAMILY = 1,2` حاليًا). قرار مطلوب: إما اختبار تخطيط
  الآيباد ولقطاته، أو جعله آيفون فقط (`TARGETED_DEVICE_FAMILY = 1`) للإصدار
  الأول — وهو الأسهل والأقل مخاطرة.
- فيديو معاينة (App Preview) اختياري.
- لا لقطات تحمل شعارات TikTok أو أسعار شراء خارجي.

## ملاحظات مراجعة مقترحة (تُلصق في ASC بالإنجليزية)

```
Rise prepares MP4 videos on-device so they keep their original quality
(up to 4K/120fps) when uploaded to social platforms. Processing runs
locally in the app; videos are never uploaded to our servers.

Demo account (free plan, weekly credits included):
  Email: <REVIEWER_EMAIL>
  Sign-in: <email link / Sign in with Apple / Google test account>
  (Replace with a working reviewer account before submitting.)

How to test:
1. Sign in with the demo account.
2. Tap "اختر مقطعك" and pick any MP4 from Files (a short 1080p clip works).
3. Review the analysis, choose a quality mode, and process.
4. Save/share the result. The guide tab explains uploading via the
   platform's web studio; that external link is informational only.

Account deletion: Account tab (حسابي) → Delete account (حذف الحساب) →
confirm. This permanently deletes the account and its data on our backend.

Purchases: <CHOOSE ONE TRUTHFULLY>
  (a) "Credits/subscriptions are offered via In-App Purchase (StoreKit)."
  (b) "The iOS app is free; weekly credits are granted at no charge and
       there is no purchase flow or external purchase link in the app."

Rise is not affiliated with TikTok.
```

## قائمة ما يحتاج قرار/حساب المستخدم

- [ ] حساب مطوّر أبل (99$/سنة) + هوية + بيانات بنكية/ضريبية إن وجد بيع
- [ ] قرار الدخول: Sign in with Apple أم إزالة Google؟ (P0-2)
- [ ] قرار البيع: StoreKit IAP أم نسخة iOS مجانية فقط؟ (P0-3)
- [ ] بريد دعم رسمي + تحديث صفحتي الخصوصية/الشروط على الموقع (P0-5)
- [ ] آيفون فقط أم Universal مع آيباد؟ (اللقطات والتخطيط)
- [ ] حساب مراجعة تجريبي بنقاط كافية
- [ ] زر حذف الحساب + روابط قانونية في تبويب «حسابي» بواجهة SwiftUI
- [ ] اختبار فعلي على جهاز: الدخول (Google/بريد)، معالجة مقطع كبير،
      الحفظ/المشاركة، حذف حساب تجريبي
- [ ] TestFlight لجولة تجريبية قبل الإرسال للمراجعة
- [ ] بناء بأحدث Xcode/SDK تفرضه أبل وقت الرفع، ورفع رقم البناء كل إرسال
- [ ] إعلان حقوق المحتوى (Content Rights) في ASC وتصنيف عمري بالاستبيان

## ملاحظات إضافية

- إصدار التطبيق الحالي `1.0 (1)` من إعدادات المشروع؛ ارفع رقم البناء مع كل
  رفع إلى ASC.
- أيقونات الوضع الداكن/المصبّغ (iOS 18) اختيارية؛ يمكن إضافتها لاحقًا.
- إمكانية الوصول (Dynamic Type/VoiceOver/تباين) ليست شرط قبول صريحًا لكنها
  تحسّن التقييم وتقلل ملاحظات 4.2.
- لا توجد إشعارات دفع ولا قدرات خاصة حاليًا؛ لا تضف entitlements لا تستخدمها.
