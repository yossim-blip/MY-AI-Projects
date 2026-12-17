# ShelvX: מפת דרכים

אפיון: [2026-12-17-shelvx-mvp-design.md](../specs/2026-12-17-shelvx-mvp-design.md)

## מצב נוכחי

עודכן: 2026-12-18

- **הושלמו ומוזגו ל-`main` המקומי:** שלבים 1, 2 ו-3. כל הבדיקות עברו.
- **שלב 4 (שיתוף):** הושלם ונסקר בענף `stage-4-sharing`, וטרם מוזג. [התוכנית](2026-12-17-stage-4-sharing.md).
- **שלב 3 (תמונות וקבלות):** הושלם ומוזג ל-`main` המקומי. כל הבדיקות עברו, והסקירה המסכמת תוקנה. [התוכנית](2026-12-17-stage-3-files.md).
- **שלב 5 (אחריות):** הושלם ונסקר בענף `stage-5-warranty`, וטרם מוזג. המייל וה-Push מדומים מקומית עד שבעל המוצר יבחר ספק וכתובת שולח. [התוכנית](2026-12-17-stage-5-warranty.md).
- **שלב 6 (אדמין):** הושלם ונסקר בענף `stage-6-admin`, וטרם מוזג. [התוכנית](2026-12-17-stage-6-admin.md).
- **הענפים בנויים זה על זה:** `stage-6-admin` כולל את שלבים 4, 5 ו-6, ומיזוג שלו ל-`main` מביא את שלושתם.
- **השלב הבא:** שלב 7, ענן. מתחיל רק באישור מפורש של בעל המוצר.
- **גיבוי:** אין מאגר מרוחק. הומלץ לבעל המוצר לפתוח מאגר פרטי.
- **טרם נבדק:** ענן אמיתי, התחברות Google אמיתית, טלפון אמיתי (כולל אייפון ללא רשת) והפעלת `maintenance` לפי שעון.

### הערות לשלבים הבאים (מתוך שלב 3)

- **שלב 7:** דלי Storage באזור `us-east1`. הגדרת CORS בדלי, ש-`getBlob` דורש. הרשאה ל-Storage rules לקרוא את Firestore. בדיקת מצלמה, PDF ותמונה ללא רשת באייפון ובאנדרואיד אמיתיים.
- **ממצאים קטנים שנדחו בשלב 3** (בסדר חשיבות משוער, באנגלית כפי שנרשמו):
  - purge can delete an item restored during its run; hides the failure reason (log error code)
  - Remove confirmation buttons stay active after going offline (a queued photo:null can later erase a newer photo)
  - focus not returned after closing the viewer / opening the remove confirmation
  - long file name in the remove confirmation has no overflow-wrap and is not bidi-isolated
  - a 51 MB source photo is refused with "limit is 10 MB" (source limit is 50 MB)
  - damaged image only tested with a mock decoder; a damaged PDF starting with %PDF- is accepted
  - object URL leaks if the page is left while a document loads; late-cancelled upload can leave an orphan; removed photo stays in device cache until evicted
  - README says cache is wiped on "delete local data" — no such action in the UI (sign-out and discard only)

- **ממצאים קטנים שנדחו בשלב 4:**
  - "Not now" on the invitation page after a connection failure forgets the invitation (the link still works)
  - losing a household that is not the open one restarts the app without an explanation, also from a half-filled form
  - the reason for the disabled household menu offline is only a tooltip (the offline banner is visible)
  - focus is not returned after closing a confirmation on the members page

- **ממצאים קטנים שנדחו בשלב 5:**
  - each alert run delivers at most 300 messages, in no fixed order; a much larger backlog would end as `too_late`
  - if queueing throws before any household is read, that run delivers nothing and is not recorded (the next run continues)
  - when the server drops a device, its switch still shows "on" until the next daily confirmation
  - if sign-out itself fails, notifications on that device are already off, with no message
  - showing a notification is tested with the real worker script in a stand-in scope, not in a browser (the headless one has no notifications)
- **ממצאים קטנים שנדחו בשלב 6:**
  - a member whose access is closed disappears from the members list without a note, and the owner cannot remove them from the screen; if they cancel or are released, they return
  - automatic error reports count towards the 20 a day, so a person whose app keeps crashing may be refused when writing one
  - the lists of deletion requests, reports and failed messages show at most 100, with no "more" note
  - a member who waits for deletion is not counted when the owner asks to delete their own account
  - focus is not returned after closing a confirmation on the administration screens; the bad address message is not linked to its field
- **שלב 7, מתוך שלב 6:** לחבר את מצב החיסכון להתראת התקציב. לתת הרשאת אדמין רק לחשבון Google עם אימות דו-שלבי. לבדוק העלאה אחת כשמסמך `config/app` קיים, ולבדוק ביטול אסימון בענן אמיתי.
- **שלב 7, מתוך שלב 5:** לממש `MailSender`, ולהחשיב פסק זמן של הספק כ"אולי נשלח". להגדיר `APP_URL`, מפתח VAPID ומזהה שולח. לבדוק Push באייפון ובאנדרואיד אמיתיים.

## שלבים

כל שלב מסתיים בגרסה עובדת ובדוקה. תוכנית מפורטת נכתבת לפני תחילת כל שלב.

| שלב | מה יעבוד בסופו | תנאי סיום עיקרי | תוכנית |
|---|---|---|---|
| 1. תשתית | הרשמה למוזמנים, התחברות, בית אישי, עברית ואנגלית, תצוגה לטלפון, טאבלט ומחשב | משתמש שאינו מוזמן אינו מקבל גישה. רענון או לחיצה כפולה אינם יוצרים שני בתים | הושלם: [שלב 1](2026-12-17-stage-1-foundation.md) |
| 2. מלאי | מיקומים, פריטים, חיפוש, סל מחזור ועבודה ללא רשת | עריכה ללא רשת מסתנכרנת. פתיחה חוזרת קוראת רק שינויים. חיפוש ב-5,000 פריטים מהיר | הושלם: [שלב 2](2026-12-17-stage-2-inventory.md) |
| 3. קבצים | תמונות, קבלות ותעודות אחריות | משתמש זר אינו יכול לקרוא קובץ. קובץ לא מתאים נחסם | הושלם: [שלב 3](2026-12-17-stage-3-files.md) |
| 4. שיתוף | הזמנות, חברים, העברת בעלות ומעבר בין בתים | קישור פועל פעם אחת ורק לשבעה ימים. חבר שהוסר מאבד גישה | הושלם: [שלב 4](2026-12-17-stage-4-sharing.md) |
| 5. אחריות | אזור אחריות, Push ומייל | כל סף נשלח פעם אחת, בשעה ובשפה הנכונות | הושלם: [שלב 5](2026-12-17-stage-5-warranty.md) |
| 6. אדמין | ניהול משתמשים, אישור מחיקות, תקלות ומצב חיסכון | מי שאינו אדמין נחסם בשרת. מחיקה אינה מתבצעת ללא אישור | הושלם: [שלב 6](2026-12-17-stage-6-admin.md) |
| 7. ענן | `staging` ואז `production` | בדיקות הענן עברו, והפריסה ל-`production` אושרה במפורש | תיכתב בהמשך |

## תלות בבעל המוצר

| מתי | מה נדרש |
|---|---|
| לפני שלב 1 | אישור להתקין Java 21 וכלי פיתוח במחשב |
| לפני שלב 5 | בחירת ספק מייל וכתובת שולח |
| לפני שלב 7 | התחברות ל-Google, הגדרת חיוב ורשימת מוזמנים |

עד שלב 7 הכול רץ על המחשב, ללא חשבון ענן וללא עלות.

## כללי עבודה חסכוניים

- שיחה חדשה לכל שלב. נקודת הפתיחה היא האפיון, תוכנית השלב ויומן ההתקדמות.
- פיתוח ב-Sonnet, ברצף וללא סוכן לכל משימה. תכנון שלב וסקירה אחת בסופו ב-Opus.
- תקלה שלא נפתרה בשני ניסיונות מבוססים עוברת לבדיקה נקודתית ב-Opus.
- בזמן העבודה מריצים בדיקות רלוונטיות בלבד, ובסוף השלב את כולן. פלט ארוך נשמר לקובץ וקוראים רק את סופו.
- לא מוותרים על בדיקות הרשאה ועל הסקירה המסכמת.
