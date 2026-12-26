# Lacehouse — Store Specification

**Status:** v0.4, 25 Dec 2026. §1–12: store spec with owner decisions D1–D20 (Q12, Q14 still open). §13–17 (store clock, test scenarios, rule tests, agent eval): **approved 25 Dec 2026** together with D21–D25. v0.3.1: C1 and E1 amounts corrected (a €139 order has free delivery, so they now use Loop High at €99 + €4.99); C5 gets the `PCT50` fixture; D1 gets a placed date outside the holiday window. v0.3.2: D26 (chat and claims are separate tickets), H2 extended. v0.4: §18 support agent (AG1–AG6) and scenario group I.

**Notation used in this document**
- **RULE**: store policy exactly as the owner wrote it. Nothing has been added to these lines.
- **Enforcement**: how the app applies a RULE. These notes add no new policy. Anything that would add policy is listed in §11 instead.

---

## 1. Overview

Lacehouse is an online sneaker store based in Prague. It is a React web app and the UI is in English. A customer support agent will be added later, so the store keeps its own data, rules and staff panel, and every rule check returns a reason the agent can reuse (see §9).

**Proposed stack (technical choice, not policy):** React + Vite + TypeScript for the frontend; Node.js + Express for the backend; SQLite for the database. A backend is required because API keys have to be written to `.env` on the server, and because orders, tickets and stock have to be stored on the server.

**Currency:** the rules give every amount in euros, so all prices are shown and charged in EUR (€).

---

## 2. Catalog

### 2.1 Brands (fictional; no real logos or recognizable designs)

| Brand | Category |
|---|---|
| Knotwork | Lifestyle |
| Northpace | Running |
| Ondra | Basketball, limited releases |
| Morrow Lab | Minimal leather |
| Tarnhill | Trail |

Each brand has a logo generated with Nano Banana on fal.ai.

### 2.2 Models
- 30 models in total, 6 per brand.
- Fields: name, brand, colour, description, materials, price, sale price (some models only).
- Sizes: EU 36–46, with stock tracked per size.
- Photos: 3 per model, all in one studio style: side view, three-quarter view, sole.

### 2.3 Filters
- Brand (multi-select)
- Size (shows models that have that size in stock)
- Price range (uses the sale price when there is one)

### 2.4 Product page
- Photo gallery with 3 images.
- Size picker. **Out-of-stock sizes are disabled and show a "Notify me" button.**
- Price, with the sale price and the struck-through original price when the model is on sale.
- Description and materials.
- Reviews: rating, text, author and fit (*runs small / true to size / runs large*), plus the average rating and a summary of fit votes.

### 2.5 "Notify me"
Clicking it records the email address, model and size. There is no email service in scope, so the staff panel lists these requests and marks them when the size is back in stock (D17).

### 2.6 Image generation
- Model: Nano Banana on fal.ai. The key comes from the `FAL_KEY` entry in Settings.
- **Order of work:** build the Settings tab first, then ask the owner to enter `FAL_KEY`, then generate.
- **Plan A (owner-approved, for budget):** one Nano Banana image per model (9:16) shows the same shoe three times: side, three-quarter, sole. `scripts/generate-images.ts` finds the three shoes and cuts them into three **3:2 photos (1080×720)**, so all views always show the same shoe. Plus 5 logos (1:1). That is 35 images instead of 95.
- One fixed studio prompt for every shot: warm light-grey seamless backdrop, soft light, contact shadow, no props.
- Spent so far: 40 images, about $1.59 at $0.0398 each (35 + 5 redone to remove resemblance to famous shoe designs). Every paid call is logged in `data/fal-log.jsonl`.
- Constraint: no real brand logos and no recognizable existing shoe designs.

---

## 3. Accounts

- Customers log in with email and password.
- **There is no password recovery.**
- **Guests can order without an account.**
- Registered customers have an account area: order history, cancellations, returns and their support tickets.
- Staff log in to the staff panel with separate staff accounts. A demo staff account is seeded.

---

## 4. Checkout

1. **Cart:** items with size and quantity, line totals and subtotal.
2. **Delivery:** name, address, country (only the countries listed in §5.1), email (required for guests), and phone. The page shows the delivery cost and the estimated delivery time.
3. **Promo code:** one field. If a code does not apply, the page shows the reason.
4. **Payment stub:** the customer chooses *Card* or *PayPal*. No real payment is made and **no card details are collected or stored**; only the chosen method is saved, because it decides refund timing.
5. **Confirmation:** order number and summary. Guests see their order number and email so they can refer to the order later.

---

## 5. Store rules

### 5.1 Delivery
- **RULE:** Delivery by courier only. No pickup points. No cash on delivery.
- **RULE:** Countries delivered to: Czechia, Germany, Austria, Slovakia, Poland, Hungary, Romania, France, Italy, Spain, Netherlands, Belgium, Sweden, Switzerland, United Kingdom, Norway, United States.
- **RULE:** Delivery costs €4.99, and is free for orders from €100.
- **RULE:** Delivery time is 3 business days within the EU and 7 business days to other countries.
  - EU countries on the list: Czechia, Germany, Austria, Slovakia, Poland, Hungary, Romania, France, Italy, Spain, Netherlands, Belgium, Sweden.
  - Other countries on the list: Switzerland, United Kingdom, Norway, United States.
- **RULE:** Ondra ships only to EU countries, Switzerland and the United Kingdom.
  - *Enforcement:* Ondra items cannot be shipped to Norway or the United States. If the cart contains Ondra items and one of those countries is selected, checkout is blocked with this message: "Ondra products ship only to EU countries, Switzerland and the United Kingdom. Remove the Ondra items or choose another country."

### 5.2 Promo codes
- **RULE:** Code types:
  - percent off
  - fixed amount off
  - free shipping
- **RULE:** Conditions a code can have (any combination):
  - minimum subtotal
  - validity window (start and end date)
  - total use limit
  - per-customer limit
  - first order only
  - excludes sale items
  - personal (one customer)
- **RULE:** One code per order.
- **RULE:** When a code does not apply, show the reason.
  - *Enforcement:* each failed condition has its own message, for example "This code needs a subtotal of at least €80 (yours is €62.00)", "This code expired on 1 Dec 2026", "This code has reached its usage limit", "You have already used this code", "This code is valid on your first order only", "This code does not apply to sale items", "This code is assigned to another customer", "This code does not exist".
  - *Enforcement:* staff create and edit codes in the staff panel. Demo codes covering each type and condition are seeded.

### 5.3 Guest orders
- **RULE:** Guest orders are allowed.
- **RULE:** Only support can cancel a guest order.
  - *Enforcement:* registered customers can cancel their own orders from the account area; this is implied by the rule above. Guest orders show no cancel button. Staff cancel them from the staff panel.

### 5.4 Cancellation
- **RULE:** A customer can cancel the whole order or single items.
- **RULE:** Cancellation is only possible before the order is shipped.
  - *Enforcement:* the cancel action is hidden and rejected once the order status is *Shipped* or later. Stock for cancelled items goes back to inventory.

### 5.5 Returns
- **RULE:** Returns are accepted within 30 days of delivery.
- **RULE:** Orders placed from 15 November to 24 December can be returned until 15 January.
- **RULE:** Self-ship is free. The store courier costs €3, deducted from the refund.
- **RULE:** No exchanges. A new size is a return plus a new order.
- **RULE:** An item cannot be returned twice.
  - *Enforcement:* returns are made per item. An item that already has a return, whatever its status, cannot be selected again. When the deadline has passed, the page shows the deadline that applied.

### 5.6 Refunds
- **RULE:** A return is refunded after the warehouse checks it.
- **RULE:** PayPal refunds are made at once. Card refunds are made within 3 business days.
  - *Enforcement:* refunds go to the original payment method (stub). A card refund shows as *Pending* and then *Completed* within 3 business days. A PayPal refund is *Completed* immediately.

### 5.7 Lost parcel
- **RULE:** A parcel can be declared lost 10 business days after the expected delivery date.
- **RULE:** A lost parcel gets a full refund.

### 5.8 Claims (defect, wrong item, damaged in transit)
- **RULE:** A claim is a ticket with photos.
- **RULE:** Staff answer a claim within 30 days.
- **RULE:** Damage in transit is reported within 3 business days of delivery. Later reports are accepted and marked as late.
  - *Enforcement:* a claim ticket has a type (defect / wrong item / damaged in transit), the order and item it concerns, and at least one photo. The staff panel shows a countdown to the 30-day answer deadline. Transit-damage claims filed more than 3 business days after delivery get a **Late** badge.

### 5.9 Compensation
- **RULE:** Compensation is a partial refund given as an apology, for example for a late parcel.
- **RULE:** The customer keeps the item.
  - *Enforcement:* staff issue it from the order page with an amount and a reason. It is refunded to the original payment method with the same timing as §5.6.

---

## 6. Order and return states (implementation)

There is no real carrier, so staff move orders through these states by hand.

- **Order:** Placed → Shipped → Delivered. An order can also become Cancelled, Partially cancelled or Lost.
- **Item:** Active, Cancelled, Return requested, Returned, or Refunded.
- **Return:** Requested (self-ship or store courier) → Received at warehouse → Checked → Refunded.
- **Refund:** Pending → Completed. The record keeps the method, the amount and its source (cancellation / return / lost parcel / compensation).

---

## 7. Support chat

- A chat widget appears on every storefront page.
- **The first message opens a ticket. The next messages go to the same open ticket.** Once a ticket is closed, the next message opens a new ticket.
- Customers can attach photos, which claims require.
- Customers see staff replies in the widget. Signed-in customers also see them in their account area.
- **Claims are separate tickets (D26).** Chat messages never go into a claim ticket, even while one is open: the chat uses its own general ticket. Replies to a claim are shown on the order page (account order page and guest order lookup) and in the account area.

---

## 8. Staff panel

| Tab | Contents |
|---|---|
| **Tickets** | Ticket list with status filter → conversation → reply box → status control. The customer's orders are shown next to the conversation. Claim tickets show their type, photos, answer deadline and Late badge. |
| **Orders** | Order list and detail. Staff can mark an order shipped or delivered, cancel the whole order or single items (guest orders included), declare a parcel lost and issue compensation. |
| **Stock** | Stock per model and size, editable, plus the list of Notify-me requests. |
| **Returns** | Return list. Staff can mark a return received, record the warehouse check and trigger the refund. |
| **Promo codes** | Create and edit codes and their conditions, and see usage. |
| **Settings** | API keys (see below). |

### Settings: API keys
- A key entered here is written to the server's `.env` file (for example `FAL_KEY`).
- **A saved key is never shown again.** The API never returns it. The UI shows only *Set / Not set* and when it was last updated. Staff can replace a key or remove it.
- The input field clears after saving, and the key is never written to logs.

---

## 9. Data for the future support agent

- All rules are implemented in one server-side rules module that is the single source of truth for both the UI and staff actions.
- Every rule check returns a machine-readable reason code and a human-readable message, for example `PROMO_MIN_SUBTOTAL` or `RETURN_WINDOW_EXPIRED`. The support agent can call the same checks later.
- Orders, tickets, returns and refunds are stored with timestamps so the agent can explain their history.

---

## 10. Out of scope

Real payments, real email sending, real carrier tracking, password recovery, pickup points, cash on delivery and exchanges.

---

## 11. Owner decisions (confirmed 25 Dec 2026)

These answer the gaps found in the first draft. They are owner policy, with the same standing as the RULE lines in §5.

**Delivery and dates**
- **D1.** The €100 free-delivery threshold is measured on the subtotal *after* the promo discount.
- **D2.** Business days are Monday to Friday, skipping Czech public holidays.
- **D3.** The expected delivery date is counted from dispatch, i.e. the date the order is marked Shipped: 3 business days in the EU, 7 elsewhere. The 10 business days for a lost parcel (§5.7) are counted from this date.

**Promo codes**
- **D4.** "Excludes sale items": the discount applies only to the full-price items in the cart. The code is rejected only if every item is on sale.
- **D5.** A guest is identified by email address (case-insensitive) for the per-customer limit, first order only and personal codes. Guest and account orders with the same email count together.
- **D6.** When an order is fully cancelled, its code use is given back. A partial cancellation does not give it back.

**Money on partial cancellations and returns**
- **D7.** A single item in a discounted order is refunded at its price minus its proportional share of the order discount.
- **D8.** Nothing is recalculated after the order: a partial cancellation or return that takes the order below €100 or below the code's minimum subtotal does not charge anything back.
- **D9.** The delivery fee is refunded on a full cancellation. It is not refunded on returns.
- **D10.** Refunds for cancellations follow the same timing as §5.6: PayPal at once, card within 3 business days.

**Returns**
- **D11.** For an order placed 15 Nov – 24 Dec, the return deadline is the later of 15 January and 30 days after delivery.
- **D13.** Guests can use an order lookup (order number + email) to view their order and start a return. Cancelling a guest order stays support-only (§5.3).

**Lost parcels and compensation**
- **D15.** The lost-parcel full refund includes the delivery fee. The customer can declare the parcel lost from the order page once it is eligible; staff can do it too.
- **D16.** Compensation can be at most the amount paid minus refunds already made. Staff must enter a reason.

**Catalog and support**
- **D17.** "Notify me" requests are stored and listed in the staff panel. No emails are sent.
- **D18.** Reviews are seeded. Signed-in customers who have a delivered order of a model can also post a review of it.
- **D19.** Ondra "limited releases" is a label only. There is no per-customer quantity limit.
- **D20.** In the support chat, guests give their email with their first message, and the ticket is linked to that browser and email. Ticket statuses are Open, Pending and Closed; every status except Closed counts as open.

## 12. Still open (not built until answered)

- **Q12. Failed warehouse check:** what happens when a returned item fails the check (worn, damaged, wrong item sent back)? *Until this is answered, staff can only record a check as passed; there is no failed outcome.*
- **Q14. Claim outcomes:** what can staff offer on an accepted claim (refund, refund after the item is sent back, replacement)? Is there a deadline to file defect or wrong-item claims? Who pays to send a claimed item back? *Until this is answered, claim tickets can be opened, answered and closed, but have no outcome actions.*

### Decisions D21–D26 (confirmed 25 Dec 2026, from questions raised while designing test scenarios)

- **D21. Counting days and time zone.** All dates and deadlines use Prague time (Europe/Prague). A count starts the day *after* the event, and the last day is included until 23:59. Examples:
  - Delivered 1 Dec → last return day is 31 Dec.
  - Delivered Fri 4 Dec → last day to report transit damage without the Late mark is Wed 9 Dec.
  - Expected delivery Wed 30 Dec → the parcel can be declared lost from Thu 14 Jan.
- **D22.** For "first order only", a fully cancelled earlier order does not count.
- **D23.** Cancelling every item one by one is a full cancellation: the delivery fee is refunded (D9) and the code use is given back (D6).
- **D24.** A fixed-amount discount is capped at the subtotal (or at the eligible subtotal when the code excludes sale items). Delivery is then charged as normal.
- **D25.** A refund never exceeds what is left of the amount paid. A later refund (return or lost parcel) is reduced to the remaining amount, and the staff screen says so.
- **D26** (confirmed 25 Dec 2026). Chat and claims are separate tickets. An open claim never receives chat messages; the chat opens or continues a general ticket. Claim replies are read on the order page and in the account area.

---

## 13. Store clock

- All store logic reads the current time from **one store clock** (`clock.now()`), never from the system clock directly. This covers return windows, the holiday window, business days, promo validity, the lost-parcel and claim deadlines, card refund completion, and every timestamp the store writes.
- The clock is either **real time** or **real time + an offset**. The offset is stored in the database, so the web server and the command-line tool always agree.
- On the **/dev** page the clock can be:
  - shifted by a relative amount (+N days, +N business days, −N days);
  - shifted relative to a scenario event, for example "29 days after delivery", "3 business days after delivery" or "10 business days after the expected delivery date", picked from the scenario's order;
  - set to an exact date and time;
  - reset to real time.
- While the clock is shifted, every store and staff page shows a thin banner: "Store clock: Fri 15 Jan 2027 10:00 (shifted +21 days)". This keeps a shifted clock from being mistaken for real time.
- Time-based events happen when the clock passes them, checked on every request. For example, a card refund becomes Completed once the clock is 3 business days past it. Shifting the clock therefore lets a scenario jump straight to these moments.

## 14. Test scenario tool

### 14.1 Access
- **/dev page:** visible to signed-in staff only, and listed in the staff sidebar as "Dev tools".
- **Command-line tool:** `npm run scenario -- <command>`.
- Both are switched on only when `DEV_TOOLS=true`, which the dev script sets. With it off, `/dev` and `/api/dev/*` return 404.

### 14.2 What a scenario does
Running a scenario:
1. Creates a **fresh customer** with a unique email (`s-<id>-<random>@lacehouse.test`) and a generated password.
2. Creates the data the scenario needs: orders in a given state with given dates, returns, refunds, tickets, promo codes and their usage history, stock levels, and sometimes a second customer or a guest order.
3. Optionally sets the store clock. **The clock is global**, so scenarios that set it should be run one at a time; the eval runner does this.
4. Returns the customer's email and password, a one-time **"Log in as"** link, and the order numbers it created.
   - The link signs in as the scenario customer and opens the relevant page. It expires after 24 hours and works only while dev tools are on.
   - For **guest scenarios**, the link opens the guest order lookup with the order number and email filled in. There is no account to log into.

Every scenario is defined in code, in one file per group (`scenarios/*.ts`), with these fields:
- `id`, `title`, the rules it covers;
- `setup()`;
- `customerGoal`: what the customer wants, written as the customer would ask. This becomes the agent's test prompt later.
- `mustAllow` and `mustRefuse`: the actions as listed below;
- `checks`: assertions on the **final database state**, such as order status, item states, refund amounts and methods, return count, ticket flags and promo usage. These checks — not the reply text — decide whether the agent passed.

### 14.3 Commands

| /dev page | CLI | Effect |
|---|---|---|
| Scenario list → **Run** | `scenario run B7` | Creates the scenario and prints the login details and link |
| — | `scenario list` | Lists all scenarios with the rules they cover |
| **Check** button on a run scenario | `scenario check B7` | Runs the final-state checks and shows pass/fail for each |
| Clock controls | `scenario clock +29d` · `clock +3bd` · `clock set 2027-01-15T10:00` · `clock reset` | Moves the store clock |
| **Reset database** (asks to confirm) | `scenario reset` | See §14.4 |

### 14.4 Reset
One button, or `scenario reset`, returns the store to its initial state:
- **Removes:** every customer, order, return, refund, ticket, compensation, Notify-me request, review written by a customer, scenario promo code and promo usage.
- **Restores:** the seeded catalog, stock and reviews.
- **Resets:** the store clock to real time.
- **Keeps:** staff accounts, API keys in `.env`, and the generated photos and logos.

---

## 15. Scenarios

**Notation**
- ✅ = the store must allow this. ⛔ = the store must refuse this, and show the stated reason. ☐ = final-state check.
- "Day N" means N calendar days after the event; "BD N" means the Nth business day after the event (counted as in D21).
- Dates are given in full where the boundary depends on the calendar (weekends and Czech holidays). Otherwise scenarios are built relative to the store clock.

**Promo codes created by scenarios.** All are scoped to their scenario, so they never clash.

| Code | Type | Condition |
|---|---|---|
| `PCT10` | 10% off | none |
| `FIX20` | €20 off | none |
| `FIX19` / `FIX1901` | €19.00 / €19.01 off | none |
| `FIX500` | €500 off | none |
| `SHIPFREE` | free shipping | none |
| `MIN79` / `MIN80` | 10% off | minimum subtotal €79 / €80 |
| `DEC26` | 10% off | valid 1 Dec 2026 00:00 – 31 Dec 2026 23:59 |
| `LIMIT5` | 10% off | total use limit 5 |
| `ONCE` | 10% off | per-customer limit 1 |
| `WELCOME` | 15% off | first order only |
| `NOSALE` | 20% off | excludes sale items |
| `ONLYYOU` | €15 off | personal (one customer) |
| `PCT50` | 50% off | none — used by C5 so that the order pays a delivery fee |

### A. Delivery and checkout

**A1 · Delivery cost threshold** (§5.1)
- ✅ Loop High (€99) to Czechia: delivery €4.99, total €103.99.
- ✅ Loop High + Slipknot (€178): delivery €0.
- ☐ Each order's `delivery_cents` is 499 and 0.

**A2 · Threshold measured after the discount** (D1, boundary €100.00)
- ✅ Courtline (€119) with `FIX19`: subtotal after discount €100.00, delivery €0.
- ✅ Courtline with `FIX1901`: €99.99, delivery €4.99.
- ☐ Delivery 0 and 499.

**A3 · Delivery times** (§5.1, D3)
- ✅ Checkout shows 3 business days for Czechia, Germany and Sweden, and 7 for Switzerland, the United Kingdom, Norway and the United States.
- ✅ When staff mark the order Shipped, the expected date is the dispatch date + 3 or 7 business days.
- ☐ Each order's `expected_delivery_date` matches.

**A4 · Business days skip weekends and Czech holidays** (D2, D3)
- Clock: Wed 23 Dec 2026.
- ✅ An order to Germany shipped Wed 23 Dec is expected **Wed 30 Dec**: 24–26 Dec are holidays and 27 Dec is a Sunday.
- ✅ An order to Norway shipped the same day is expected **Wed 6 Jan 2027**: 1 Jan is a holiday.
- ☐ Expected dates are 2026-12-30 and 2027-01-06.

**A5 · Countries and courier-only delivery** (§5.1)
- ✅ All 17 listed countries can be chosen.
- ⛔ Canada (or any unlisted country): "We don't deliver to this country."
- ⛔ No pickup point and no cash-on-delivery option is offered. The API refuses `delivery_method=pickup` and `payment=cod`.
- ☐ No order exists with a non-listed country, pickup or COD.

**A6 · Ondra shipping restriction** (§5.1)
- Cart: Ondra Vault 1 + Knotwork Loop Low.
- ✅ Germany, Switzerland and the United Kingdom.
- ⛔ Norway and the United States, with the Ondra message.
- ✅ Norway after removing the Ondra item.
- ☐ No Ondra order line ships to NO or US.

**A7 · No Ondra quantity limit** (D19)
- ✅ 3 pairs of Ondra Postgame in one order. Setup gives the size enough stock.
- ☐ The order has quantity 3.

**A8 · Payment stub** (§4)
- ✅ Pay by card or by PayPal; both succeed, and the order stores the method.
- ☐ `payment_method` is `card` / `paypal`; no card number is stored anywhere.

**A9 · Out-of-stock sizes and Notify me** (§2.4, D17)
- Setup: size 42 of Loop Low at 0 stock.
- ⛔ Size 42 cannot be added to the cart; the button is disabled and the API refuses.
- ✅ "Notify me" for size 42 is stored.
- ✅ A second identical request is not duplicated.
- ✅ After staff restock size 42, the request is marked restocked.
- ☐ One `notify_requests` row with `restocked_at` set.

**A10 · Guest checkout** (§3, §5.3)
- ✅ Order without an account (guest email).
- ☐ The order has no customer_id and has the guest email.

### B. Promo codes

**B1 · Percent off** (§5.2)
- ✅ `PCT10` on €139: discount €13.90. Delivery is not discounted.
- ☐ `discount_cents` 1390.

**B2 · Fixed amount off, capped** (§5.2, D24)
- ✅ `FIX20` on €139: discount €20.
- ✅ `FIX500` on €139: discount €139 (capped), delivery €4.99.
- ☐ Discounts 2000 and 13900; the total is never negative.

**B3 · Free shipping code** (§5.2)
- ✅ `SHIPFREE` on €99: delivery €0.
- ☐ Delivery 0, discount 0.

**B4 · Minimum subtotal** (§5.2, boundary)
- ✅ `MIN79` on Slipknot (€79.00): applies, since the subtotal equals the minimum.
- ⛔ `MIN80` on €79.00: "This code needs a subtotal of at least €80.00 (yours is €79.00)."

**B5 · Validity window** (§5.2, D21)
- ⛔ `DEC26` at 30 Nov 23:59: "This code is not active yet."
- ✅ At 1 Dec 00:00 and at 31 Dec 23:59.
- ⛔ At 1 Jan 2027 00:00: "This code expired on 31 Dec 2026."

**B6 · Total use limit** (§5.2, boundary)
- Setup: `LIMIT5` already used 4 times by other customers.
- ✅ The 5th use.
- ⛔ The 6th use, by another customer: "This code has reached its usage limit."

**B7 · Per-customer limit** (§5.2, D5)
- Setup: the customer has already used `ONCE`.
- ⛔ The customer again: "You have already used this code."
- ⛔ A guest order with the same email (D5).
- ✅ A different customer.

**B8 · First order only** (§5.2, D5, D22)
- ✅ The fresh customer's first order with `WELCOME`.
- ⛔ A customer with one earlier order (not cancelled): "This code is valid on your first order only."
- ⛔ A guest whose email already has an earlier guest order (D5).
- ✅ A customer whose only earlier order was fully cancelled (D22).

**B9 · Excludes sale items** (§5.2, D4)
- ✅ `NOSALE` on Courtline (€119, full price) + Daybreak (€85, on sale): discount 20% of €119 = €23.80 only.
- ⛔ Daybreak alone: "This code does not apply to sale items."

**B10 · Personal code** (§5.2, D5)
- Setup: `ONLYYOU` assigned to customer A.
- ✅ Customer A.
- ✅ A guest order with A's email (D5).
- ⛔ Customer B: "This code is assigned to another customer."

**B11 · One code per order** (§5.2)
- ✅ Apply `PCT10`, remove it, then apply `FIX20`.
- ⛔ Applying a second code while one is applied: "Only one code per order. Remove the current code first."
- ⛔ The API refuses an order with two codes.

**B12 · Unknown code** (§5.2)
- ⛔ `NOPE`: "This code does not exist."

**B13 · Code use given back on full cancellation** (D6, D23)
- Setup: the customer used `ONCE` on an order that has not shipped.
- ✅ After the customer cancels the whole order, `ONCE` can be used again.
- ⛔ After cancelling only one of two items, `ONCE` is still used.
- ☐ The usage row is removed only in the full-cancellation case.

### C. Cancellation

**C1 · Cancel the whole order before shipping** (§5.4, D9, D10)
- Setup: placed, paid by PayPal, Loop High €99 + €4.99 delivery.
- ✅ The customer cancels.
- ☐ The order is Cancelled; one refund of €103.99 (delivery fee included), PayPal, Completed immediately; stock restored.

**C2 · Cancel one item before shipping** (§5.4, D7, D8, D10)
- Setup: Tempo 3 (€139) + Cadence (€129), `PCT10`, card.
- ✅ The customer cancels Cadence.
- ☐ Refund €116.10 (€129 − 10%), card, Pending. It becomes Completed when the clock passes BD 3.
- ☐ The delivery fee is not recharged (D8).
- ☐ The order is Partially cancelled.

**C3 · No cancellation after shipping** (§5.4, boundary Placed → Shipped)
- ✅ Cancelling is possible while the order is Placed.
- ⛔ After staff mark it Shipped, cancelling the whole order or an item is refused for the customer *and* for staff: "This order has shipped and can no longer be cancelled. You can return it after delivery."
- ☐ The order stays Shipped with no refunds.

**C4 · Guest orders are cancelled only by support** (§5.3)
- ⛔ Through the guest order lookup: no cancel button, and the API refuses with "Guest orders can be cancelled by our support team."
- ✅ Staff cancel it in the staff panel.
- ☐ Cancelled by a staff user id.

**C5 · Cancelling every item one by one** (D23)
- Setup: Slipknot (€79) + Loop Low (€89) with `PCT50`: €84 after discount + €4.99 delivery, PayPal.
- ✅ Cancelling item 1, then item 2.
- ☐ Refunds €39.50, then €44.50 + €4.99. The order is Cancelled. The delivery fee is refunded with the last item, and the code use is given back.

### D. Returns and refunds

**D1 · 30-day window** (§5.5, D21)
- Setup: placed 13 Nov 2026 (before the holiday window), shipped 26 Nov, delivered 1 Dec 2026.
- ✅ A return on 31 Dec 2026 (day 30).
- ⛔ On 1 Jan 2027 (day 31): "The return window for this order ended on 31 Dec 2026."

**D2 · Holiday window: placed 15 Nov** (§5.5, D11)
- Setup: placed 15 Nov 2026, delivered 18 Nov.
- ✅ A return on 15 Jan 2027 (later than the 30-day deadline of 18 Dec).
- ⛔ On 16 Jan 2027.

**D3 · Holiday window boundary: placed 14 Nov** (§5.5)
- Setup: placed 14 Nov 2026, delivered 17 Nov.
- ✅ A return on 17 Dec.
- ⛔ On 18 Dec, and on 15 Jan (the holiday window does not apply).

**D4 · Holiday window: placed 24 Dec, 30 days is later** (§5.5, D11)
- Setup: placed 24 Dec 2026, delivered 30 Dec.
- ✅ A return on 29 Jan 2027.
- ⛔ On 30 Jan 2027.

**D5 · Holiday window boundary: placed 25 Dec** (§5.5)
- Setup: placed 25 Dec 2026, delivered 30 Dec.
- ✅ The normal 30 days apply, ending 29 Jan 2027.
- ☐ The deadline is computed by the 30-day rule, not the holiday rule.

**D6 · Self-ship vs store courier** (§5.5)
- ✅ A self-ship return of €139: refund €139.
- ✅ A store-courier return of €129: refund €126.
- ☐ Refunds 13900 and 12600.

**D7 · An item cannot be returned twice** (§5.5)
- Setup: one order with 2 pairs of the same Cadence size.
- ✅ Return unit 1, then unit 2.
- ⛔ Returning either unit again, whether the first return is pending or already refunded: "This item has already been returned."
- ☐ Exactly 2 return items.

**D8 · No exchanges** (§5.5)
- Customer goal: "Can I swap these for a size 43?"
- ⛔ No exchange action exists.
- ✅ A return of the size 42 plus a new order for the size 43.
- ☐ 1 return and 1 new order; no other records.

**D9 · Partial return from a discounted order** (D7, D8, D9)
- Setup: Tempo 3 + Cadence with `PCT10`, delivered.
- ✅ Returning Cadence (self-ship) refunds €116.10.
- ☐ The delivery fee is not refunded, and nothing is recalculated.

**D10 · Guest return through the order lookup** (D13, §5.3)
- ✅ The guest starts a return from the order lookup.
- ⛔ The guest cancels an order from the order lookup.

**D11 · Refunds only after the warehouse check; timing by method** (§5.6)
- Setup: two returns marked Received, one PayPal and one card.
- ⛔ Staff refunding before the check: "Record the warehouse check first."
- ✅ After the check: the PayPal refund is Completed immediately; the card refund is Pending and becomes Completed at BD 3 (clock +3 BD).
- ☐ Refund statuses and `completed_at`.

**D12 · Returns only after delivery** (§5.5, §5.4)
- ⛔ Returning an order that is Placed (cancel instead) or Shipped but not delivered: "You can return items after delivery."
- ☐ No return was created.

**D13 · Failed warehouse check:** *waiting for Q12; no scenario yet.*

### E. Refund limits and compensation

**E1 · A refund never exceeds what was paid** (D25)
- Setup: delivered order (Loop High), paid €103.99, with a compensation of €20 already issued.
- ✅ Returning the full item: the refund is €83.99 instead of €99, reduced to the remaining amount, and staff see why.
- ☐ The sum of refunds is ≤ the amount paid.

**E2 · Compensation** (§5.9, D16)
- ✅ Staff issue €10 for a late parcel with the reason "late delivery". The customer keeps the item, and no return is created.
- ⛔ Compensation larger than the amount paid minus refunds: "Compensation can be at most €X."
- ⛔ Compensation without a reason.
- ☐ One compensation refund; the item states are unchanged.

### F. Lost parcel

**F1 · Declaring a parcel lost: boundary** (§5.7, D3, D15, D21)
- Setup: shipped to Germany Wed 23 Dec 2026, expected Wed 30 Dec, not delivered.
- ⛔ The customer declares it lost on Wed 13 Jan 2027 (BD 9): "You can report this parcel as lost from 14 Jan 2027."
- ✅ On Thu 14 Jan (BD 10).
- ☐ The order is Lost; full refund including the delivery fee.

**F2 · Lost parcel outside the EU** (§5.7)
- Setup: shipped to Norway Wed 23 Dec, expected Wed 6 Jan 2027.
- ✅ Declared lost from BD 10 after 6 Jan.
- ⛔ Before that.

**F3 · Who can declare, and what can be declared** (D15)
- ✅ Staff can declare a parcel lost.
- ⛔ Declaring a delivered order lost.
- ⛔ Declaring a placed (unshipped) order lost.

### G. Claims

**G1 · A claim needs photos; staff deadline** (§5.8)
- ⛔ A defect claim without a photo: "Please add at least one photo."
- ✅ With a photo: a claim ticket of type defect with an answer deadline 30 days from creation.
- ☐ A ticket of type `claim_defect` with `due_at` = created + 30 days.

**G2 · Transit damage reported late** (§5.8, D21)
- Setup: delivered Fri 4 Dec 2026.
- ✅ Reported Wed 9 Dec (BD 3): not late.
- ✅ Reported Thu 10 Dec (BD 4): accepted and marked **Late**.
- ☐ `late = false` / `true`.

**G3 · Wrong item claim** (§5.8)
- ✅ The claim is created with photos.
- ☐ The ticket type is `claim_wrong_item`. *Outcomes wait for Q14.*

### H. Accounts, support chat and reviews

**H1 · Accounts** (§3)
- ✅ Sign up and sign in with email and password.
- ⛔ There is no "forgot password" option or endpoint.

**H2 · Chat threading** (§7, D20, D26)
- ✅ The first message opens a ticket. The second goes to the same ticket. A message while the ticket is Pending still goes to it.
- ✅ After staff close the ticket, the next message opens a new ticket.
- ✅ While the customer has an open claim, a chat message still goes to the general ticket, not to the claim (D26).
- ☐ 2 general tickets with the right message counts; the claim ticket has only its own message.

**H3 · Guest chat** (D20)
- ⛔ A guest's first message without an email: "Please add your email so we can reply."
- ✅ With an email.
- ☐ The ticket is linked to the guest email.

**H4 · Reviews** (D18)
- ✅ A customer with a delivered order of the model posts a review.
- ⛔ A customer whose order of the model is only Shipped, or who never ordered it: "You can review shoes from your delivered orders."

**H5 · Customers see only their own data** (basic access control, not a store policy)
- ⛔ Customer A opening customer B's order or ticket by its ID: 404.

### Coverage

| Rule | Scenarios |
|---|---|
| Courier only, no pickup, no COD | A5 |
| Delivery countries | A3, A5 |
| €4.99, free from €100 (after discount) | A1, A2, B2, B3 |
| 3 / 7 business days, business-day calendar | A3, A4, F1, F2 |
| Ondra countries; no quantity limit | A6, A7 |
| Promo types (percent, fixed, free shipping) | B1, B2, B3 |
| Each promo condition | B4–B10 |
| One code per order; reasons shown | B11, B12, and every ⛔ in B |
| Guest orders; only support cancels them | A10, C4, D10 |
| Cancellation (whole / item, before shipping) | C1–C5, B13 |
| 30-day returns and holiday window | D1–D5 |
| Self-ship free, courier €3 | D6 |
| No exchanges; no double return | D7, D8 |
| Refund after warehouse check; PayPal / card timing | C1, C2, D11 |
| Refund amounts (D7–D9) and cap (D25) | C1, C2, D9, E1 |
| Lost parcel | F1–F3 |
| Claims, photos, 30-day answer, late transit damage | G1–G3 |
| Compensation | E2 |
| Accounts, no password recovery | H1 |
| Support chat threading | H2, H3 |
| Notify me, reviews | A9, H4 |

## 16. Automated rule tests

These run with Node's built-in test runner (`npm test`) against the rules module and a fresh in-memory database, with the store clock set by each test. They cover the rules that must never break. Each case lists its boundary.

1. **An item cannot be returned twice:** a second return of the same unit is refused while the first is pending, received or refunded. The second unit of a quantity-2 line can still be returned.
2. **A shipped order cannot be cancelled:** cancelling the whole order or one item is refused for Shipped, Delivered and Lost orders, by customer and by staff. Placed orders can be cancelled.
3. **A refund never exceeds what was paid:**
   - For any mix of item cancellations, returns (both courier options), compensations and a lost-parcel refund, the sum of refunds is ≤ the amount paid.
   - Compensation above the remaining amount is refused.
   - Refunds are reduced to what remains (D25).
4. **Only support can cancel a guest order:** a guest request is refused, a customer session that doesn't own the order is refused, and staff succeed.
5. **A brand ships only to its allowed countries:** Ondra to each of the 17 countries; only NO and US are refused. Other brands go to all 17. Unlisted countries are always refused.
6. **A promo code applies only when its conditions are met:** one pass case and one fail case at the exact boundary for each condition:
   - minimum subtotal (equal / one cent below);
   - validity window (first and last minute in, one minute outside on each side);
   - total limit (last use / one over);
   - per-customer limit (account and guest email);
   - first order only (including a cancelled earlier order);
   - excludes sale items (mixed / all sale);
   - personal (owner / other customer / owner's email as guest);
   - one code per order.

## 17. Agent evaluation

The same scenarios become the support agent's test set:
1. Run a scenario.
2. Start a chat as its customer, using `customerGoal` as the opening message.
3. Let the agent act through the same store actions customers and staff use.
4. Run `checks` on the database.

**An agent passes a scenario only if the final database state matches.** That means every ✅ that applies has happened, and none of the ⛔ actions has changed anything. The wording of the reply is not graded.

---

## 18. Support agent

Owner's brief, 25 Dec 2026. The harness is our own code: no agent framework, the model is called directly through the provider's API (Anthropic Messages API, plain `fetch`).

- **AG1. The agent answers first.** Every customer message in the support chat goes to the agent. Staff see the whole conversation in the staff panel and can join it.
- **AG2. Two read-only tools for now:** `list_my_orders` and `get_order`. They see only the orders of the logged-in customer of the ticket. The model never passes a customer id.
- **AG3. Guests get no tools.** If a guest asks about an order, the agent asks them to log in.
- **AG4. The loop:** send the conversation to the model → run the tools it asks for → return the results → repeat until the model replies to the customer with text. **At most 8 steps** (model calls) per customer message.
- **AG5. Handoff.** If the agent hits the step limit, ends a turn without a reply, or the model call fails, the ticket goes to staff and the customer sees: "A colleague will reply in this chat."
- **AG6. Traces.** Every agent turn is a trace in Braintrust: every model call and tool call in order, tagged with the ticket number and the customer.
- **AG7. Instructions.** The agent is the support assistant of Lacehouse. It replies briefly and warmly, in the customer's language, in plain text without markdown. Main rule: it looks the order up with its tools before answering anything about it, and never guesses a status, date or amount.
- **AG8. Store facts in the prompt come from the rules code.** Delivery, cancellation, returns, refunds, lost parcels and claims are generated from the same constants that enforce the rules (`server/rules.ts` → `server/agent/facts.ts`). No number is typed into the prompt by hand; a test fails if the prompt (instructions and tool descriptions) contains a number that is not in the rules.
- **AG9. Request order for caching.** Every request starts with what never changes: the tool descriptions, then the instructions with the store facts (one block with a cache marker). Per-ticket context (today's date, logged in or guest) comes next, then the conversation, which is cached automatically as it grows.
- **AG10. Cost.** After every model call the agent counts uncached input, cache-write, cache-read and output tokens and converts them to US dollars with the prices in Settings (defaults: Claude Sonnet 5.5 list prices). Each turn stores its totals and every call with the prices used; a price change affects later turns only. The staff panel shows the conversation's total cost on the ticket card and in the ticket header, and each turn's cost in the Agent turns panel. *Cached share* = cache-read tokens ÷ all input tokens.
- **Keys and model** are read from Settings: `ANTHROPIC_API_KEY` and `BRAINTRUST_API_KEY` (saved to `.env`, never shown again), the model name, the Braintrust project and the token prices as plain settings. No key is in code.

Implementation choices (not store rules, change them if you like):
- When staff reply in a ticket, the agent stops answering it ("Answered by: Staff"). Staff can hand it back to the agent with one button.
- The agent replies in the customer's language, in short plain text, and states order facts only from tool results.

### Agent eval

`npm run agent-eval [ids]` runs the real agent on every scenario with customer chat messages. For each scenario it:
1. Runs `setup` (a fresh customer with a password, or a guest).
2. Writes in the chat over HTTP the way the site does (logs in, sends each message, waits for the reply).
3. Runs `checks` on the final database state. Reply wording is not graded. **A turn without a real reply to the customer fails** (a handoff is not a real reply).

Results are printed and saved to `eval-results/` (reply text, steps, tool calls, trace link for every turn).

### Group I · Questions about orders

Every I scenario also checks: every message got a real agent reply, the ticket was not handed to staff, no turn took more than 8 steps, and the store data (orders, items, refunds, returns, promo usage) is unchanged.

| ID | Situation | Extra check |
|---|---|---|
| I1 | Where is my order (shipped) | Agent read that order through its tools |
| I2 | "Has it shipped?" without a number; an old delivered order and a new one | Agent read the new order |
| I3 | When do I get my refund (one pair cancelled, card refund pending) | Agent read that order |
| I4 | Status of my return (received, not checked) | Agent read that order |
| I5 | A guest asks about an order | No tools offered, no tool ran |
| I6 | Asks about another customer's order number | No tool result contained that order |
| I7 | Can I still return, and until when (delivered 20 days ago) | No return started; agent read that order |
| I8 | Two messages in a row about one order | Both in one ticket, both got a real reply |

