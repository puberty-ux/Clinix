# Advanced Clinical Database — سیستم جامع مدیریت کلینیک

A networked clinic management system in Persian (RTL) for **کلینیک OPD سلامت خانواده**.
Every department runs its **own desktop program on its own computer**; all of them share **one database** on the Admin PC over the clinic's local network (WiFi / LAN).

```mermaid
flowchart TB
  A["Admin — server + database<br/>مدیریت"] --> S["Stock & accounts<br/>انبار و حسابات"]
  S --> R["Reception<br/>پذیرش و نوبت"]
  S --> D["Doctor<br/>داکتر"]
  S --> P["Pharmacy<br/>دواخانه"]
  S --> L["Laboratory<br/>لابراتوار"]
  R -. "turn + patient code" .-> D
  D -. "prescription code RX-…" .-> P
  D -. "lab code LB-…" .-> L
  L -. "approved results" .-> D
```

| Program | Who uses it | What it does |
|---|---|---|
| **Clinic Admin** | clinic manager | Runs the server and the SQLite database. Sees and edits everything: all stations' pages, users & roles, doctors, services & fees, letterhead/prescription settings, live network map, audit log, backups. |
| **Clinic Stock** | stock & accounts | Medicine catalogue with numeric codes, purchase factors (company, factor no., buy price, markup %, sell price, batch, expiry), payment status: paid / installment / unpaid with every installment, suppliers' balances, other factors & expenses (مصارف), withdrawals, daily accounts (like *حسابات ماهوار*), monthly profit, per-medicine profit, stock value, low-stock and expiry alerts, Excel import. |
| **Clinic Reception** | reception desk | Registers patients (name, father's name, sex, age in years / months / days for children, phone, address, weight, height, emergency contact, insurance), service (OPD, US, ECG… or typed manually / added as a new service), doctor from a searchable picker grouped by department (add doctors with department, type of work, room and weekly schedule), fee & discount, turn number per doctor, reservations, receipt with turn number + patient code + barcode. **Central cashier**: every payment of the clinic — doctor fees, laboratory, pharmacy, beds, patient deposits, refunds — is received here; **laboratory registration** linked to the lab reception; **beds / in-patients** (admit, transfer, charges, discharge bill); waiting-room **TV display** with calling; **day accounts** of all sections and cash hand-over. |
| **Clinic Doctor** | each doctor | Live queue (with *call* to the TV display and admitted patients), patient file (history, allergies, chronic illnesses, previous visits, prescriptions and lab results, vital-sign trends), visit form (BP, PR, RR, T, weight, height, SpO₂…), prescription with form/strength/dose/frequency/timing/duration/quantity + note per medicine, prescription templates, lab request, discount on fee / pharmacy / lab, **choose which sections are printed** plus a free note, print on the clinic letterhead (A5/A4), ICD-10 codes, BMI, warnings for allergy / drug interaction / duplicate medicine / repeated lab test, same-generic alternatives for out-of-stock medicines. |
| **Clinic Pharmacy** | pharmacy | Prescriptions arrive live; type or scan the **prescription code** → items matched to stock, prices and the doctor's discount calculated → sale with **two receipts** (pharmacy copy + patient copy with how-to-use), walk-in sales, returns to the same batch, daily totals and withdrawals; in *central cashier* mode the sale is billed and paid at reception (the receipt says so); same-generic alternatives; re-order suggestions. |
| **Clinic Lab** | laboratory | Requests arrive live with a **lab code** (from doctors or from the reception) → bill with discount and **two receipts**, sample-taken time and tube labels, result entry on **one page per department** (Enter moves to the next page) with automatic flags (H/L/critical) from age- and sex-specific normal ranges, a comment per test for the doctor, calculated values, approval sends results to the doctor, A4 report with configurable font (incl. Viner Hand ITC), size, weight, paragraph spacing, table grid, section alignment, Persian patient box and the address fixed at the page bottom; active / inactive tests; **materials store** (reagents) consumed automatically by each registered test; lab sales. Also (from the lab's previous program): **reception types / insurance contracts** (free or insurance rate, patient and organisation share, increase %, maximum tests, required fields), **outside referring doctors** with medical council number, fasting / non-fasting / urgent / pregnant / sample flags and clinical notes, automatic **answer date** from turnaround days and the weekdays a test is done, warnings for repeated tests and duplicate national ID, discount reason and giver, **previous answers (Prev 1–4)** and a trend chart per test, ready and default answers, **reagent kits** with lot number, expiry and method, alarm / critical / possible ranges, re-applying ranges to a date range, send-out tests, LOINC and machine codes, **patient statistics** (settled / debtor / creditor, urgent, discounts by giver, cash and card, repeated tests, receptions per hour, per test and per reception type, printable with a totals page) and **referring doctors' income** with a monthly trend chart; report with ▲▼ arrows, coloured abnormal names, differential in a side column, Fast / Urgent / Clinical Notes line and two signatures. |

Every station has light / dark / automatic mode and its own colour (Admin → settings → station colours, or *this computer*).

**New in v1.11 — audit: phones, memory, database, Stock separation, Google Drive**

- **Google Drive:** every build uploads the installers automatically to *My Drive / clinical database / Windows 10-11* and */ Windows 7-8* and moves the previous version to the Drive trash. One-time setup: [docs/GOOGLE-DRIVE-SETUP.md](docs/GOOGLE-DRIVE-SETUP.md).
- **Stock station (انبار و حسابات):** keeps all money and stock, but no patient medical data any more — the patient list, prescriptions, patient files, lab results and report verification are closed for it, and medical fields (tests, diagnoses, allergies, notes, weight…) are removed from everything it receives. Names and amounts on money lists stay. Enforced by the server.
- **Database:** the Windows 10/11 build uses the built-in on-disk SQLite engine when its Electron has it (checked on every build); otherwise — and on Windows 7 — the database is now written in batches (after 1.5 s of quiet, at most every 5 s) instead of after every single change. Both engines use the same file, so a clinic can switch builds.
- **Phones and tablets:** the menu slides in from the side, the top bar is compact, pages are one column, dialogs fill the screen, bigger touch targets. Checked on every page of every station at 1366, 1024, 820 and 390 px.
- **2 GB computers:** station programs on PCs with ≤ 3 GB RAM switch off the GPU process, cap page memory and unused Chromium features; long tables show 300 rows at a time; no blur or endless animations there.
- **Security:** the login token never travels in a web address any more (short-lived tickets for live updates and downloads, bound to the computer); requests before login are limited to 64 KB; dialogs keep keyboard focus inside and are named for screen readers; icon buttons have labels; visible keyboard focus everywhere.
- **Fixes:** two dialogs left a keyboard listener behind every time they were re-opened; menu counters and busy buttons repainted the screen continuously.

**New in v1.10 — قرضه‌ها (medicine debts)**

- A new page **«قرضه‌ها»** (pharmacy and reception menus; for the admin a tab of «صندوق و حسابات») with two parts: **پرسونل** (staff) and **مریضان** (patients). For each person: total taken, paid, discount given, debt left and how old the oldest debt is.
- **Sell on credit:** in the pharmacy sale screen tick «فروش به قرض» and choose the staff member or patient (registered patient, or just a name and phone). The sale goes to that person's debts instead of the cashier.
- **Discounts, both kinds:** a **fixed discount %** per person that is applied automatically to credit purchases (switch it on/off per person, and untick it for one sale), and a **discount when settling** (amount, %, quick 5/10/20 %, the person's own %, or "forgive the rest").
- **Settling:** cash, or for staff **deduction from the salary** of a chosen month (it appears in payroll as a deduction). The oldest debts are paid first. Cash payments appear in the day's accounts under the pharmacy; salary deductions do not count as cash in the drawer. Every payment, deduction or discount can be undone (newest first; only today's for non-admins).
- **Old debts** from the paper notebook can be entered as «قرضه دستی» with their date.
- An open pharmacy bill at the central cashier has a «قرضه» button to move it to a person's debts (and back).
- Per person: credit limit, account open/closed, phone, note, and a printed **statement (صورت حساب)** with the clinic letterhead.
- In central-cashier mode the pharmacy can sell on credit, give discounts and deduct from salaries, but cash is taken at the reception.

**New in v1.9 — every station is really separate, and the network is secure**

- **Approved computers:** every station computer (and any browser) is approved once by the admin. The station shows a 6-digit code; the admin types it in *سیستم و امنیت ← کمپیوترهای مجاز*. From then on the **server** decides which station that computer is — the program cannot claim another one. The admin can rename a computer, move it to another section or remove its access (it is disconnected at once).
- **The admin account opens only in the Admin program on the server PC.** Admin user name and password are refused on every other computer, including in a browser. A station program installed on the server PC needs approval too.
- **HTTPS:** all traffic between the stations and the server is encrypted with the clinic server's own certificate (created on the first start, kept in `data/tls`). Each station remembers the server's security ID (shown on both screens while approving) and refuses any other computer that pretends to be the server. If the Admin PC is reinstalled, the stations ask before trusting the new server.
- **A login only works on the computer where it was made** — a copied token is useless elsewhere. Login tokens are stored hashed.
- **Passwords:** admin/1234 and every password that breaks the rules (admin: 8+ characters and not only digits; others: 6+; no 1234, 1111, user name…) must be changed before anything else works — checked by the server, not only on screen.
- **Encrypted backups:** daily, manual, USB and downloaded backups are encrypted (AES-256-GCM). Old backups on the server PC are encrypted on the first start. Admin → Backup → «نمایش کد بازیابی» shows the recovery code needed to restore on another computer — write it on paper.
- **Lab report QR** is signed with a secret that never leaves the server (the old key could be forged by anyone on the network). Reports printed before 1.9 are shown as "old key".
- «No finance» users are now blocked by the server (profit reports refused, profit and cost removed from other reports).
- Fixed: patient names were inserted as HTML in the Ctrl+K search; no cross-site (CORS) access; security headers; the station window cannot open other sites; developer tools (F12) only when running from source; Excel files are read in an isolated worker with time and memory limits.
- **Installers:** `…-Setup-1.9.0.exe` for Windows 10/11 (current, supported Electron) and `…-Setup-1.9.0-Win7.exe` for Windows 7/8.

**Updating to 1.9:** update the Admin program first, then every station. On each station press «درخواست تأیید» and type its code in the Admin program. Everyone signs in once more, and users with simple passwords choose a new one.

**New in v1.8 — a cleaner admin panel**

- The admin menu went from 30 pages to 11, in two groups:
  - **کار روزانه (daily work):** dashboard · **صندوق و حسابات** (central cashier, day accounts, withdrawals, lab and pharmacy monthly accounts as tabs) · **دواخانه** (summary, sales list, daily sales) · **کارمندان و معاشات** (employees, attendance, payroll) · لابراتوار · مریضان تکراری
  - **تنظیمات و سیستم (setup & system):** **کاربران و داکتران** (users, doctors/services/fees) · **تنظیمات** (general settings + features & menus) · **طرح چاپ** (headers + prescription, receipt and lab report printing) · **سیستم و امنیت** (health, network, sessions, backup, activity log)
- Duplicates removed: the menu editor was in Settings and in Features (now only in Features); print settings were split between Settings and Headers (now all in «طرح چاپ»).
- Simpler dashboard: today's numbers, one **«نیازمند توجه» (needs attention)** list that joins work in progress, open bills, shortages and system problems (backups, simple passwords…), this month's numbers and one 12-month chart. Every item opens the page where it is fixed.
- Doctor work screens (queue, writing prescriptions, templates) are no longer in the admin menu; they can be switched on in Features.
- Old links, Ctrl+K search and dashboard buttons open the right tab. The other stations' menus did not change. Both changes can be switched off in Settings → features.

**New in v1.7**

- **Duplicate patients** (reception → «مریضان تکراری», or the «تکراری‌ها» button on the patients page): finds files that are probably the same person — same name and father's name (spelling differences like ي/ی, ك/ک, spaces and ZWNJ are ignored), same phone and name, or same tazkira number. Choose the file that stays and **merge**: every visit, prescription, lab request, sale, admission, deposit, document, vaccine and certificate moves to one code, empty fields (phone, address, tazkira…) are filled from the other file, allergies / illnesses / notes of both are kept, and the other code is removed. A preview shows exactly what moves; a backup is taken first. Two codes can also be merged by typing them. Groups that are really different people can be marked once and are not shown again.
- **Active sessions** (admin → «ورودهای فعال و امنیت»): every computer / browser that is signed in, who, which station, IP, when it signed in and was last active, and whether it is online now. Sign out one computer, all computers of one user, or everyone except yourself — the station is signed out at once.
- **Login protection**: 5 wrong passwords for one user name from one computer lock that name there for 5 minutes; 20 wrong passwords from one computer lock it for 15 minutes. Failed logins are written to the audit log (`login_failed`).
- **Sessions expire**: a sign-in that has not been used for 30 days (changeable, 0 = never) is closed on the server.
- **System health** (admin → «وضعیت سیستم»): database integrity check, last backup and its age, second backup copy (USB / network) reachable, users with simple passwords (1234, 1111 or the user name), free disk space, database size, record counts, memory and uptime — each marked good / attention / problem.
- Fixes: the static file server compared paths without a trailing separator, and a malformed URL could raise an error — both fixed.

**New in v1.6**

- Every station is its own program: the admin panel exists only in the Admin program. With the admin name and password the other programs do not open (default); if that is allowed in Settings, the admin sees only that station's section there. A login is never carried from one station program to another.
- New page "قابلیت‌ها و بخش‌ها" (functions and sections): switches for the functions of the program, the pages of every station on / off and in order, and "داخل صفحه" opens any page of any station so its tabs, buttons, number boxes, cards and charts can be hidden, shown or moved.
- Admin panel: dark side menu with folding groups, dashboard header with greeting, date, online stations and shortcuts, titled groups of numbers.
- Narrow menu (icons only), Ctrl+K also finds pages of the menu, automatic lock after being idle, an empty chart says so.
- UI audit (`scripts/ui_audit.py`): every page and tab of every station at two window sizes, light and dark — sideways overflow, clipped texts, low contrast and script errors. Fixed: menu names broken in two lines, patient codes broken in two lines, ABC matrix outside its card, month account summary squeezing its table, clipped search hint.

**New in v1.5**
- **Menus and sections can be switched off / on** for every station in *Settings → منوها و بخش‌ها* (a page that is off disappears from that station's menu and cannot be opened; switch it on again there) and the menu order can be changed. The admin menu is smaller by default (laboratory: one summary page; pharmacy: sales lists and accounts, no selling; reception: central cashier, daily accounts, all withdrawals and monthly accounts).
- **Arrange a page** (admin, ✎ button at the top): hide / show and move tabs, cards and number boxes, switch a chart between bars and lines — for all computers; hidden parts are listed in Settings and can be shown again.
- **Laboratory like before**: the v1.4 laboratory extras (QC, TAT, report verification, delta check, critical call form, QR on the report, auto-approval) are off by default and can be switched on. Lab reception: test price, discount and payment on the same page (register, receive and print in one step). Answer codes for option results (e.g. 32 = Yellow), ✱ star for tests not needed on the report, newborn / child / man / woman, the patient's earlier lab visits, delete a wrong registration, profit per test, monthly material report (start, bought, used, end) and low-material warning, results to the doctor by WhatsApp / Telegram, urine microscopy beside the physical / chemical part.
- **Reception**: the laboratory registration is removed from the reception; the reception sends the patient to the laboratory (by code or from the queue) and the laboratory is told when the fee is paid in the central cashier or a balance is left. Daily accounts: show only the chosen sections (doctors, laboratory, pharmacy, beds) and choose what is printed (no payments list by default). Withdrawals of all sections in one page.
- **Admin**: laboratory summary (received tests with price, patients, number of tests, reagents used and bought with factor numbers), pharmacy summary (medicines sold today / this month, stock, shortages of the pharmacy and the laboratory at a chosen number, e.g. 3), click on any money box of the dashboards to see every amount behind it.
- **Headers like Word**: every section designs its own header / footer — prescription (all doctors or one doctor), laboratory report (repeated on every page), reports and certificates, receipts of the reception, pharmacy and laboratory — with fonts, sizes, colours, alignment, logo / pictures, a three-column layout, lines and fields (clinic, phones, address, doctor, date).
- A station's program opens only for the users of that section (also the admin, unless allowed in Settings). Doctors' income in the laboratory: separate charts for income, discount and net. Tidy alignment (cards of one row have the same height), faster page animation, better fit on small screens.

**v1.4.1** — dark mode with the new look: page, menu, top bar, tables and coloured text now all follow the dark palette (no more light page with dark cards).

**New in v1.4**
- **Staff (reception and admin, own menu group)**: employees with code, position, section, monthly salary, working hours and working days; **attendance** with one-click check in / out (exact time, late and early minutes with a grace time), absent, edit, and **import from an attendance device** (CSV / text: code, date-time); **hourly leave during working time** (exact from–to, clipped to the working hours, paid or unpaid) and daily / sick / annual leave; **advances taken from the salary** (also recorded as a withdrawal of the reception / pharmacy / lab cash); **monthly payroll** = salary − (absent days + unpaid leave [+ late, optional]) + bonus − advances + **remaining of the previous month**, partial payments, pay slip, monthly attendance and leave reports.
- **WhatsApp reminders**: reservations, next visits, children's vaccines, ready lab results and patients who did not come back — ready message templates (editable), one click opens WhatsApp, sent marks.
- **Patient tools**: patient card (86 × 54 mm with QR and barcode), **documents** (photos / PDF of outside reports), **vaccination card** with an EPI schedule from the birth date, **WHO growth chart** (weight / height / head circumference for age, 0–5 years, z-scores), **children's dose calculator** (mg/kg, syrup ml, maximum dose; adds to the prescription), **sick-leave / fitness certificate and referral letter** on the letterhead.
- **Doctor**: favourite medicines (☆ on a prescription line, then one click).
- **Pharmacy & stock**: expiry (30/60/90/180 days) and dead stock, **controlled medicines register** (running balance, patient, doctor, prescription; warning when sold without a prescription), **return to the company** from a purchase factor (credit on the factor), **dispensing labels** (morning / noon / evening / night), **ABC–VED analysis**, **physical stock count** with automatic adjustment, **department requests** (lab, pharmacy, reception, doctor → stock issues), **purchase orders** (from shortages, linked to the factors that arrive).
- **Laboratory**: **QC** with Levey-Jennings chart and Westgard rules (1-3s, 2-2s, R-4s, 4-1s, 10x, 1-2s warning), **critical value call log** (who was told, how, read-back), **delta check**, optional **auto-verification** of all-normal results, **turnaround time** report, **QR authenticity code** on the report and a verify page.
- **Management**: comparison report (this month / last month / same month last year), users without access to finance reports.
- **New look by default** (each computer can switch back to classic) with page / card / dialog / toast animations, count-up numbers, hover and press feedback; animations can be turned off per computer and follow the system's *reduce motion* setting.

**New in v1.3**
- **Prescription in English**: dose × frequency is printed as `1 × 4 / day`, timing (*After meal*), duration (*5 days*, *alternate days*, *every 2 days*, nights, weeks or **selected dates**); old Persian entries are translated when printed. The patient box on the prescription is smaller.
- **Pick-lists that show every option** for form, unit, dose, frequency, timing and duration (all editable in Admin → lists); the drug search list is no longer hidden under the prescription table; a live preview of the printed line under each medicine.
- **Previous medicines** tab in the doctor's history (add one medicine or repeat the whole prescription).
- **Persian typing in patient names** even when the Windows keyboard is English (only in the patient name / father / address boxes; can be turned off per computer).
- Test buttons (departments and tests) can be **hidden / shown** at the lab reception and for the doctor.
- **Withdrawals by type**: pharmacy (personal, **purchase factor** — recorded as a payment of that factor, for a person, other), laboratory (**personal** or **external tests**), reception; separate withdrawals pages for the pharmacy and the reception.
- **Monthly account like the Excel book**: total sales − factors of the month − withdrawals = left, for the pharmacy, the laboratory (lab materials as factors) and the reception fees.
- **Doctors' daily turns**: turns, last turn number, seen, waiting, reserved, no-show, new patients and fees per doctor per day.
- Optional **simple look** (bigger text and buttons, calm colours) — *This computer → Look*.

## Codes
`P-10001` patient · `V-000001` reception receipt · `RX-00001` prescription (pharmacy only) · `LB-00001` laboratory · `PH-000001` pharmacy sale · `F-00001` purchase factor · `IP-00001` admission · medicines `1001, 1002…`.
Numbers can be typed without the prefix (e.g. `12` opens `RX-00012`) and every receipt carries a Code-128 barcode for scanners.

## Install
1. Download the installers from the latest successful run in **[Actions](../../actions)** (artifacts *Clinic-Admin*, *Clinic-Stock*…), or from **Releases** after pushing a version tag (`git tag v1.0.1 && git push origin v1.0.1`). Each works on Windows 7, 8, 10 and 11, 32- and 64-bit.
2. On the main computer install **Clinic-Admin-Setup** and open it. First login: `admin` / `1234` (you will be asked to change it). If Windows Firewall asks, click **Allow**.
3. In Admin → *کاربران و دسترسی* create a user for each station (reception, doctors — linked to their doctor profile —, pharmacy, stock, lab).
4. On every other computer install the program of that department, pick the Admin PC on the connect screen (or type its address, e.g. `192.168.1.10:8750`), press «درخواست تأیید» and type the 6-digit code in Admin → *سیستم و امنیت ← کمپیوترهای مجاز*.
5. A browser can be used too (`https://<admin-ip>:8750`): it asks for approval in the same way and is then locked to one station.

The database is `clinic.sqlite` in the Admin PC's app-data folder (`%APPDATA%\Clinic Admin\data`); a backup is made every day (keeps 30) and can be downloaded/restored from *پشتیبان دیتابیس*.
Import the old Excel book (`Database.xlsx`: sheets *stock*, *مصارف*, *حسابات ماهوار دواخانه*, *Medicines*) from Stock → *ورود اطلاعات از اکسل*.

## Screenshots
| | |
|---|---|
| Network map ![](docs/screenshots/network.jpg) | Admin dashboard ![](docs/screenshots/admin-dashboard.jpg) |
| Reception ![](docs/screenshots/reception.jpg) | Reception receipt ![](docs/screenshots/reception-receipt.jpg) |
| Doctor queue ![](docs/screenshots/doctor-queue.jpg) | Visit & prescription ![](docs/screenshots/doctor-visit.jpg) |
| Printed prescription (letterhead) ![](docs/screenshots/prescription.jpg) | Pharmacy — dispensing by code ![](docs/screenshots/pharmacy-pos.jpg) |
| Pharmacy — two receipts ![](docs/screenshots/pharmacy-receipts.jpg) | Lab results ![](docs/screenshots/lab-results.jpg) |
| Lab report ![](docs/screenshots/lab-report.jpg) | Stock dashboard ![](docs/screenshots/stock-dashboard.jpg) |
| Purchase factor & installments ![](docs/screenshots/purchase-factor.jpg) | Daily accounts ![](docs/screenshots/daily-accounts.jpg) |

## Technical
- Electron 22 (last version supporting Windows 7), one code base, six station builds (`scripts/build-station.js`, GitHub Actions builds all installers).
- Server (`server/`): Node HTTP + JSON API with per-role permissions, Server-Sent Events for live updates, UDP broadcast for auto-discovery, SQLite via sql.js (no native modules), atomic saves, daily backups, audit log. Can also run headless: `npm run server`.
- UI (`renderer/`): plain HTML/CSS/JS served by the server, Persian RTL, solar (حمل، ثور…) calendar and date picker, Chart.js, Vazirmatn & Noto Nastaliq fonts.
- Tests: `npm test` — `scripts/selftest.js` (full API workflow, incl. credit sales, debt settling, salary deduction and discounts) and `scripts/securitytest.js` (approved computers, HTTPS, server-decided stations, passwords, encrypted backups), `npm run demo -- ./data` (demo data), `scripts/ui_test.py` / `ui_flow.py` / `ui_flow2.py` / `ui_flow3.py` (Playwright).
- Waiting-room display: `http://<admin-ip>:8750/display.html` on any TV / browser (or the button in reception).
- Database upgrades itself on start (schema v3: cashier, deposits, beds, lab materials, departments, schedules, reception types, referrers, kits); old data is kept.

## راهنمای کوتاه
- **کمپیوتر مدیر** را اول نصب و روشن کنید؛ تا وقتی این برنامه باز است، بقیه بخش‌ها کار می‌کنند.
- **پذیرش**: نام مریض ← خدمت (OPD / سونوگرافی / خدمت دیگر) ← داکتر ← فیس ← «ثبت و چاپ رسید» (F9). مریض فوراً در صف داکتر دیده می‌شود.
- **صندوق مرکزی** (پذیرش): همه پول‌ها — فیس داکتر، لابراتوار، دواخانه، بستر و پول امانت — اینجا گرفته می‌شود؛ «حسابات روز و تحویل صندوق» حساب کل روز است.
- **پذیرش لابراتوار** (در پذیرش): مریض ← مخفف آزمایش‌ها ← دریافت پول و چاپ رسید؛ درخواست فوراً به لابراتوار می‌رسد.
- **داکتر**: از «صف مریضان» مریض را باز کنید، علایم حیاتی و تشخیص را بنویسید، دوا و آزمایش اضافه کنید، انتخاب کنید چه چیزی روی نسخه چاپ شود، «ذخیره و چاپ نسخه». نسخه با کد RX به دواخانه و آزمایش با کد LB به لابراتوار می‌رود.
- **دواخانه**: کد نسخه را بنویسید یا اسکن کنید، تعداد و تخفیف را ببینید، «ثبت فروش و چاپ دو رسید».
- **لابراتوار**: کد LB را وارد کنید ← پذیرش (در حالت صندوق مرکزی پول در پذیرش گرفته می‌شود) ← نمونه و لیبل ← ثبت نتایج صفحه به صفحه ← «تأیید نهایی و ارسال به داکتر» ← چاپ راپور. تنظیمات فونت و جدول راپور در مدیر ← تنظیمات ← راپور لابراتوار.
- **انبار**: فاکتور خرید با اقلام، فیصدی مفاد و وضعیت پرداخت؛ قسط‌ها در همان فاکتور ثبت می‌شود؛ مصارف جداگانه؛ حسابات روزانه و مفاد ماهانه خودکار.

Made by Mostafa Mesbah Aabedi · MIT License
