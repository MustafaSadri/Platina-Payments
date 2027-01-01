# Platina payments, connected to MoySklad

Alex records money received. Each saved payment becomes an **incoming payment** in MoySklad, linked to the invoice of each sales order Alex picked, or to the order itself if it has no invoice. Mustafa, the admin, records what happened to the money after that: conversions, settlements, goods received, and everybody's balance.

## Start

You need Node.js 20.15 or later.

```
npm install
npm run adduser -- alex Alex             # prints Alex's password once
npm run addadmin -- mustafa Mustafa      # the same for Mustafa
npm start                         # http://localhost:8080
```

On Windows, `.\alex.cmd` starts the app and opens it in the browser. While `NO_LOGIN=alex,mustafa:admin` is in `.env`, no password is needed and the name at the top switches between the two dashboards, but only on this computer. **Remove it before putting the app on a server.**

Forgotten password: `npm run password -- alex`

## Database: Neon

Everything is kept in one PostgreSQL database on [Neon](https://console.neon.tech): payments, handovers, expenses, users and the proof files. Putting a new version of the app online doesn't touch it.

1. In the Neon console create a project (region Frankfurt), press **Connect** and copy the connection string.
2. Put it after `DATABASE_URL=` in `.env` and start the app. It contains a password: never commit or share it. On a server, set the same `DATABASE_URL` there.
3. At the first start the app creates the tables. The database starts empty.

How the data is protected:

- The tables change only through numbered steps in `db.js`. **Add new steps at the end; never edit or remove a used one, never drop or empty a table.** Each runs once, all or nothing.
- The database itself refuses to delete payments, their orders, handovers, expenses, proofs and the log. Removing in the app only marks a record.
- A copy of everything goes to `data/backups` on the computer that runs the app: at the start, every 15 minutes when something changed, and on `Ctrl + C`. The newest 30 days are kept. Proofs are copied to `data/proofs`. `npm run backup` makes one now. A server that wipes its disk loses its copies, so also run `npm run backup` on your own computer regularly.
- `npm run restore -- <file>` puts a copy into an **empty** database and compares every record.
- If the database is empty but this computer has a copy with records, the app stops instead of starting from zero.
- Try big changes on a Neon branch, with its own `DATABASE_URL` and an empty `MOYSKLAD_TOKEN`. Never use the live token with a test database.

When nobody uses the app it leaves the database alone, so Neon can sleep.

## Put it on Render

New Web Service from this repository, region Frankfurt, **one** instance.

- Build command: `npm ci --omit=dev`
- Start command: `node server.js`
- Environment: `DATABASE_URL`, `MOYSKLAD_TOKEN`, `MOYSKLAD_OFFICE`, `MOYSKLAD_OWNERS`. Leave out `NO_LOGIN`; with it the app refuses to start there.

Alex signs in with a login and password. Make them on your computer with `npm run adduser -- alex Alex`, or set a new password with `npm run password -- alex`; both go into the same database.

## Connect MoySklad

Without a token the app runs in practice mode, with made-up customers. To go live:

1. In MoySklad, create an access token for a user who can view counterparties, employees, sales orders and invoices, and supplier invoices, reports and expense categories, and view, create and change incoming and outgoing payments.
2. Put it after `MOYSKLAD_TOKEN=` in `.env` and restart. Never commit or share `.env`.
3. Record one small payment and check it in MoySklad: the amount, the customer and the linked order.

Practice entries are hidden once a token is set and are never sent.

## How it works

- Orders come live from MoySklad, oldest first. Paid, cancelled, un-posted and foreign-currency orders are left out.
- Ticked orders are filled oldest first; any amount can be typed by hand. The whole payment must be linked to orders, or it cannot be saved.
- The payment gets the status RECEIVED, the chosen office and the owner set in `MOYSKLAD_OWNERS`. The comment is `CASH` plus the note, or for Alex card the note itself, which starts as `transfer to alex card`.
- A third-party card needs its owner, a phone or card number and the bank. They make the note, such as `transfer to +7 (905) 000-00-00 alfa (Satpal)`, which Alex can edit. Only the last 4 digits of a card number are kept.
- For USDT, any two of USDT, rate and roubles give the third. MoySklad gets the roubles, with a note such as `Crypto: dollar rate 88.8, usdt 13 000`. Who has the USDT (Rupin, Manpreet or Alex wallet) is kept only here.
- Proofs (JPG, PNG, WebP or PDF, up to 5 files of 10 MB) are kept in the database and attached to the payment in MoySklad after it is created. A problem with a file never holds up the payment.
- The payment in MoySklad always has the date chosen in the form.
- Before saving, Alex sees everything once more. If MoySklad already has a payment of the same amount from that customer within 3 days, Alex must confirm it is a different one.
- On saving, every order is read from MoySklad again, so nobody can pay more than is left.
- Each payment has its own ID, which MoySklad stores as `syncId`. Before any repeat the app looks for that ID, so a lost connection doesn't create a second payment.
- If MoySklad refuses a payment, the reason is shown and Alex can try again or remove it.
- **Pay counterparties** creates outgoing payments, category `Закупка товаров`. Only counterparties with an unpaid supplier invoice are offered. The whole amount must be linked to their invoices, oldest first. It is paid from Alex cash, Alex card or Alex wallet, and taken off that balance here. From the wallet, any two of USDT, rate and roubles give the third, and MoySklad gets the roubles. For a payment from Alex card the note starts as `paid from alex card`.
- **Adjustments** settle orders when no money came in, such as a discount. They become incoming payments with `Virtual Adjustment Payment` ticked, and the required reason as the comment. No balance changes. If that checkbox is missing in MoySklad, nothing is created.
- **Expenses** (salary, taxi, tickets) stay only in this app and come off Alex cash or Alex card. They are never sent to MoySklad. A wrong one can be changed or removed.
- At the start, and every 5 minutes while somebody uses the app, it checks its payments in MoySklad. If one was deleted or un-posted there, Alex sees a warning on every screen. Nothing else changes: balances still include it. The warning goes away if the payment is restored. Alex can also remove a deleted payment here: MoySklad is asked once more, then it leaves the lists and balances, with its handovers. The database keeps it, marked as removed.
- Balances shows only Alex cash, Alex card and Alex wallet. Money on somebody else's card is not counted and cannot be handed over.
- Statement lists the money received and paid, and how much of each payment was handed over.
- Reports makes one Excel file for a period: a summary and a sheet for each thing ticked (money received in cash, on Alex card, on third-party cards, in USDT; handovers to each person; payments to counterparties; expenses; adjustments).
- Every entry can be changed, by Alex (own entries) and by Mustafa (everything). Changing a payment shows old and new first and then changes the same payment in MoySklad; no second one is made. If two people change the same entry, the second is told and nothing is overwritten. Who changed what, and when, is kept.
- Handovers stay in this app only. MoySklad doesn't store them.

## Mustafa's side

Nothing here is sent to MoySklad.

- **To settle**: roubles that were handed over (converted to USDT or USD, or paid as an expense), and who holds USDT, USD and INR (settled to somebody who keeps it for us, or paid out). Everyone may go below zero: then we owe them. Money on a third-party card waits with the owner of the card.
- Conversion: (roubles − expenses) ÷ rate. USDT to USD: × 3.664 ÷ 3.694, and the other way round. USDT that reaches Prince is kept in USD. Both rates can be changed in the form; the last ones are offered next time. A typed amount may differ from the calculation by 1 unit or 0.5%.
- **Goods received** takes the value of the goods off a supplier's balance, such as Spirit Age, and so closes the account.
- Payments in MoySklad that were not entered by Alex are listed from a chosen date. Mustafa says who has the money, or why there is nothing to settle.
- **Balances** and **Statement** are added up from the entries every time; no balance is stored. The statement shows opening balance, in, out and closing balance for one person, or everything, and downloads as Excel. Removed entries can be shown too.
- **Adjustments** add to or take from any balance, Alex's too, with a required reason.

| File | Does |
|---|---|
| `moysklad.js` | The only file that talks to MoySklad |
| `server.js` | Logins, rules, sending queue |
| `books.js`, `statement.js` | Mustafa's side: settlements, balances, statements and their Excel file |
| `reports.js`, `xlsx.js` | The Excel report, and the writer of Excel files |
| `db.js` | Connection to the database, and its tables |
| `copies.js` | Copies, and putting one back |
| `public/app.js`, `public/admin.js` | Alex's screens, Mustafa's screens |
| `public/` (other files) | Texts in English and Russian, money formulas and looks |

`npm test` runs the checks against a stand-in MoySklad and a temporary PostgreSQL on this computer. It never touches the real ones.
