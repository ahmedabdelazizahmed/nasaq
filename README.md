# نَسَق — نسخة تدريبية

نظام موارد بشرية لشركات المقاولات. كل الأسماء والشركات والأرقام وهمية.

## التشغيل على جهازك

المطلوب: Node 22 وPostgreSQL 16.

```
npm install
ADMIN_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run db:setup
DATABASE_URL=postgres://app_user:app_local_only@localhost:5432/nasaq npm run dev
npm test
```

## الحسابات التجريبية (كلمة السر demo1234)

| الحساب | الدور |
| --- | --- |
| hr@nasaq.demo | مدير الموارد البشرية |
| supervisor@nasaq.demo | مشرف موقع برج النخيل |
| finance@nasaq.demo | المالية |
| hr@waha.demo | عميل تاني لتجربة العزل |

## اللي لسه محاكاة أو مش موجود

- ملف الساعات بيتنزل بصيغة تفتح في إكسل، ومش ملف حماية أجور.
- مفيش استيراد إكسل لسه، ولا شغل من غير نت، ولا أجهزة بصمة.
- الدخول التجريبي بضغطة واحدة يتقفل في النسخة الحقيقية بـ DEMO_LOGIN=0.
