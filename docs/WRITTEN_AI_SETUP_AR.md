# إعداد تصحيح الامتحانات الكتابية عبر Cloudflare Workers AI

## 1. الحساب والمفتاح

1. افتح [Workers AI في لوحة Cloudflare](https://dash.cloudflare.com/?to=/:account/ai/workers-ai) واختر الحساب الخاص ببيئة الاختبار.
2. افتح **Use REST API** ثم انسخ **Account ID**. معرّف الحساب يتألف من 32 خانة سداسية عشرية.
3. اختر **Create a Workers AI API Token**. عند إنشاء مفتاح مخصص امنحه صلاحيتَي **Account → Workers AI → Read** و**Edit**، وحصر الموارد في حساب Cloudflare المطلوب. خزّنه في مدير الأسرار. [دليل Cloudflare REST API](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)

## 2. تشغيل Staging أولًا دون AI

من نسخة فرع التكامل على خادم الاختبار، اتبع [إعداد Staging](STAGING_AR.md) للحصول على `.env.staging` وصورة الوسم `staging-<full SHA>`. أضف هذه القيم إلى ملف `.env.staging` المحمي.

```dotenv
WRITTEN_EXAMS_ENABLED=true
WRITTEN_AI_ENABLED=false
WRITTEN_AI_ACCOUNT_ID=
WRITTEN_AI_MODEL=@cf/google/gemma-4-26b-a4b-it
WRITTEN_AI_USER_DAILY_LIMIT=10
WRITTEN_AI_SITE_DAILY_LIMIT=300
WRITTEN_AI_DAILY_NEURON_LIMIT=9000
WRITTEN_EXAM_INTERVAL_SECONDS=15
```

```sh
sudo sh scripts/staging/control.sh start
sudo sh scripts/staging/control.sh status
```

يشغّل `start` ترحيلات Staging ومن ثم عامل التصحيح المخصص عبر المجدول الموجود عند تفعيل `WRITTEN_EXAMS_ENABLED`. من Admin 3.0 افتح **الأسئلة الكتابية** ثم اختر الجامعة والسنة والمادة والشيت، أنشئ المسودة وراجعها وانشرها عندما يكون الشيت منشورًا. تستطيع تجربة التصحيح المحلي وإدارة المحاولات غير المحسومة داخل لوحة المشرف. بعد تفعيل AI يتوفر زر لإرسال عينة اصطناعية من معاينة المسودة إلى العامل نفسه دون إدراجها في محاولات الطلاب.

## 3. وضع مفتاح Docker Secret

ابدأ بمفتاح لحساب Staging. يُقرأ المفتاح من ملف Compose محلي محمي بصلاحية `0400` ويحتاج مستخدم الحاوية `10001` إلى قراءته. من طرفية Bash على الخادم اكتب الأوامر التالية وأدخل المفتاح عند المطالبة.

```bash
sudo bash -c 'set -eu
  install -d -m 0700 .runtime/staging
  umask 077
  IFS= read -r -s -p "Workers AI token: " written_token
  printf "\n"
  test -n "$written_token"
  printf "%s\n" "$written_token" > .runtime/staging/written_ai_api_token
  unset written_token
  chown 10001:10001 .runtime/staging/written_ai_api_token
  chmod 0400 .runtime/staging/written_ai_api_token'
```

اضبط `WRITTEN_AI_ACCOUNT_ID` في `.env.staging` واترك `WRITTEN_AI_ENABLED=false` لاختبار الاتصال أولًا. أعد تشغيل `start` كي يركّب Compose الملف، ثم نفّذ اختبار REST.

```sh
sudo sh scripts/staging/control.sh start
sudo sh scripts/staging/control.sh written-ai-test
```

الأمر يرسل دفعة اصطناعية واحدة من ثلاث مسائل تشريحية، ويتحقق من جواب عربي صحيح، وجواب إنجليزي خاطئ، ومرادف صحيح. يطبع نتائج التحقق والزمن وعدد الرموز إن أعادها المزود. حساب Cloudflare قد يحتسب هذه الدفعة ضمن الاستخدام. الأمر المباشر داخل بيئة Django هو `python manage.py check_written_ai --live`. استخدم `--measure-only` لقياس الحجم محليًا وبدون بيانات اعتماد. عند فشل الاختبار، تحقّق من اتصال HTTPS وصلاحيات المفتاح ومعرّف الحساب وتوفر النموذج في الحساب.

بعد موافقة المالك ونجاح اختبار الاتصال ومراجعة عينات التصحيح، عدّل `.env.staging` إلى `WRITTEN_AI_ENABLED=true` وأعد تشغيل `start`. افتح **إعدادات التصحيح واستهلاك AI** وتحقق من السماح بالتصحيح الخارجي. فعّل موافقة الاختبار في شاشة تسليم الامتحان بحساب تجريبي. يجب أن يصل التصحيح المحلي والحالات غير المحسومة إلى النتيجة النهائية أو المراجعة حسب الأدلة.

## 4. التشغيل المحلي أو Django دون Docker

بعد إعداد PostgreSQL وتثبيت التبعيات كما في README، اضبط `WRITTEN_EXAMS_ENABLED=true`. مثال أوامر Django، كل خدمة في طرفية منفصلة وبنفس متغيرات البيئة.

```sh
cd backend
python manage.py migrate --settings=config.settings.local
python manage.py runserver --settings=config.settings.local
python manage.py run_operations_scheduler --only written_exams --settings=config.settings.local
```

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

للاتصال الحي اختر أحد مدخلَي السر `WRITTEN_AI_API_TOKEN_FILE` لمسار ملف قابل للقراءة لدى خدمة Django أو `WRITTEN_AI_API_TOKEN` من مدير الأسرار الخاص بالخدمة. المفتاح يقرأه الخادم والعامل عند بدء التشغيل. استخدم ملفًا محميًا أو إدخالًا آمنًا، واترك المفتاح خارج ملفات Git وواجهة الإدارة وسجل أوامر الطرفية. يمكن تشغيل Compose المحلي (`compose.yaml`) بمفتاح مؤقت محقون في البيئة عند اللزوم. لبيئة الإنتاج بعد الموافقة، أضف `-f compose.written-ai.yaml` بعد ملف Compose الإنتاج، واضبط `WRITTEN_AI_SECRET_PATH` على ملف الإنتاج المحمي واستخدم حسابًا مستقلًا.

## 5. مراقبة الاستهلاك وتغيير النموذج

- في Admin 3.0 تعرض واجهة الإعدادات عدد الطلبات لآخر سبعة أيام، وحالة الطلبات، والرموز التي أبلغ عنها المزود. المحاولات تعرض سبب التعليق أو الفشل. راجع **Workers AI → Usage** و**Billing** في Cloudflare لتسوية الاستهلاك المحتسب بالـNeurons. البيانات التشغيلية المحلية تشمل الطلبات المحجوزة، وقد يغيب عدّ الرموز عند التعطل. [التسعير والحد اليومي](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- `Complete` و`Mention` يستخدمان المطابقة المحلية أولًا. حالات الغموض و`Discuss` غير المحسوم تستخدم دفعات من ثلاثة أسئلة كحد أقصى بعد موافقة الطالب. الحد الافتراضي 10 طلبات لكل طالب و300 للموقع في اليوم بتوقيت UTC، مع حجز احترازي مشترك لا يتجاوز 9,000 Neurons. تُطبق حدود Free Access أيضًا على تصحيح الامتحانات المجانية. إذا بلغ الاستخدام الحد اليومي تبقى الإجابات محفوظة وتتاح إعادة المحاولة بعد التجديد. إذا تعذر تأكيد التسليم أو تلفت الاستجابة تُحال المحاولة إلى الإدارة مع إبقاء الإجابات محفوظة.
- النموذج الافتراضي بقي `@cf/google/gemma-4-26b-a4b-it`. يصف كتالوج Cloudflare دعمه للغات متعددة وREST. نطلب JSON عبر مسار OpenAI المتوافق ونفحص بنية الاستجابة والأدلة على الخادم. اختبر أي تغيير في `WRITTEN_AI_MODEL` بأمر الاتصال والعينات العربية والإنجليزية قبل استخدامه. [بطاقة Gemma](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/) · [واجهة REST المتوافقة](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)
- لتعطيل AI فورًا داخل المنصة، أطفئ السماح بالتصحيح الخارجي في إعدادات الإدارة. ويمكن إطفاؤه على مستوى الخدمة بتعيين `WRITTEN_AI_ENABLED=false` وإعادة إنشاء الحاويات. مفتاح الامتحانات مستقل ويُطفأ من الإعدادات أو بـ`WRITTEN_EXAMS_ENABLED=false`. يحتفظ PostgreSQL بالمحاولات المحفوظة ويستعيد العامل الطابور عند إعادة تفعيل الامتحانات.

## 6. قياس التكلفة

في Gemma، وفق جدول Cloudflare في 5 ديسمبر 2026، مليون رمز إدخال يكلف ‎$0.10 ومليون رمز إخراج يكلف ‎$0.30، قبل تطبيق حصة Neurons المجانية. احسب التكلفة المقدّرة هكذا.

```text
USD = (input_tokens × 0.10 + output_tokens × 0.30) / 1,000,000
```

الامتحان الذي ينتهي بالمطابقة المحلية يستخدم صفر طلبات. قِيس نص الرسائل واستجابة مرجعية اصطناعية محليًا باستخدام [محلّل رموز Gemma الرسمي](https://huggingface.co/google/gemma-4-26B-A4B-it/blob/aab4a9eae6f41c08ee51c439470aa74be6fd81cf/tokenizer.json).

| الأسئلة التي تحتاج AI | حجم طلب REST | رموز نص الإدخال | رموز الإخراج المرجعي | التكلفة الاسمية للدفعة |
| --- | --- | --- | --- | --- |
| سؤال واحد | 1,941 بايت | 340 | 74 | ‎$0.000056 |
| ثلاثة أسئلة في دفعة واحدة | 2,683 بايت | 509 | 187 | ‎$0.000107 |

القياس خاص بعينة الاختبار. لا يشمل قالب المحادثة الذي يطبّقه Cloudflare أو رموز التفكير المحتملة. لجمع قياس فعلي لامتحان كامل، سجّل أعداد الرموز من دفعات المحاولة التجريبية أو قارِن نافذة استخدام Cloudflare قبل الامتحان وبعده على حساب Staging. مثال حسابي، إذا بلغ مجموع دفعات الامتحان 3800 رمز إدخال و1400 رمز إخراج، فالتكلفة الاسمية ‎$0.00080. هذه أعداد توضيحية. كلفة الاشتراك في Cloudflare تظل مرتبطة بخطتك وحصتك. [جدول Cloudflare](https://developers.cloudflare.com/workers-ai/platform/pricing/)
