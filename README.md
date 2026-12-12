# TIRMA

Single-origin Indian tea, sold by the harvest. Next.js 16 · TypeScript · Tailwind.

## The design

Warm, photographic, and built around the hills the tea comes from. A
photograph opens the page; the shop sits directly beneath it, so nobody has
to scroll past a manifesto to buy tea.

- **Cream, garden green, terracotta.** `#FBF7F0` paper, `#2F4A36` garden
  green, `#B5643C` clay — the colour of a kulhad and of the red earth between
  tea rows. Defined in `tailwind.config.js`.
- **Fraunces and Karla.** Fraunces is a variable serif run with its `SOFT`
  and `WONK` axes up, which rounds the terminals and swaps in the softer
  alternates; that is what keeps it warm rather than sharp and editorial.
  Karla is a humanist sans with some character, not another neutral grotesque.
- **No monospace anywhere.** An earlier build set every label in mono, which
  is most of why it read as a dashboard rather than a shop.
- **Soft corners and soft light.** `rounded-card` / `rounded-plate`, and two
  gentle shadows (`lift`, `lift-lg`). Nothing has a hard 90° corner.
- **One curve.** `cubic-bezier(0.22, 1, 0.36, 1)` on everything. Cards lift
  3px and their photo scales 4.5% on hover; that is the extent of the motion.
- **Photography does the work.** See `PHOTOS.md` for the image inventory,
  licensing and the swap-in checklist.

Everything honours `prefers-reduced-motion`.

## Content rules

Copy is specific rather than lyrical, because specifics are what a customer
can check:

- State the real elevation. Assam is a lowland tea (45–120 m) and the site
  says so, rather than borrowing a mountain.
- Name the flush and the month, not the year.
- Explain mechanisms — why highway dhaba chai tastes better, why milk goes in after the
  boil — instead of asserting quality.
- No health or medical claims anywhere.

## Structure

```
app/
  page.tsx            home — Hero, ShopRange, Gardens, Standards, StarterBox, Reviews, JournalTeaser
  tea/                shop grid and /tea/[slug] detail
  brewing/            four methods, and /brewing/[slug]
  journal/            long-form notes, and /journal/[slug]
  about/ terms/ checkout/ orders/ payment/
components/
  Hero.tsx            full-bleed garden photograph and the one-line pitch
  TeaCard.tsx         the product card, used by every grid on the site
  ShopRange.tsx       the shop, directly under the hero
  TeaGrid.tsx         filterable catalogue (client; Suspense-wrapped by the route)
  TeaDetail.tsx       product page — gallery, size picker, brew guide
  Gardens.tsx Standards.tsx StarterBox.tsx Reviews.tsx
  JournalTeaser.tsx Masthead.tsx Footer.tsx
lib/teaData.ts        the whole catalogue, recipes, journal, testimonials
types/index.ts        Product, Liquor, Recipe, JournalPost, Order
```

Adding a tea means adding one entry to `productsData`. The home page shows the
first six non-`Sets` teas; everything appears on `/tea`.

## Running it

```bash
npm install
npm run dev     # http://localhost:3000
npm test
npm run build
```

## Checkout operations

- Use separate Supabase projects, Razorpay keys and webhook secrets for test and live. Apply the migrations in order to staging first. For an existing project, inspect the recorded `20261021` migration, duplicate gateway IDs and any orphaned foreign keys before applying `20261022`. The migration deliberately does not delete legacy tables or turn legacy orders into verified receipts; reconcile older orders manually.
- Set the matching `RAZORPAY_MODE`, configure automatic capture, and subscribe the Razorpay webhook to `payment.captured`, `order.paid`, `payment.failed` and `refund.processed` at `/api/webhooks/razorpay` on the HTTPS app. Set `CHECKOUT_TOKEN_SECRET` to a separate random secret. Configure `CHECKOUT_CLIENT_IP_HEADER` only with a single-IP header your host overwrites and clients cannot spoof. Without it, rate limits are shared.
- Checkout uses a private 30-day receipt code, not the demo account or the customer's email, to access order details. Customers should save the code after checkout. Fulfill only verified **live** orders that are currently paid; enter real tracking when dispatched. Monitor authorized/pending orders using the Razorpay Dashboard, and review `razorpay_events` outcomes marked `mismatch`. For a partially created order, retry the same checkout (it can recover by its provider receipt); if the provider never created the order, confirm that in the Dashboard before starting a fresh attempt. Do not delete or retry uncertain provider orders blindly.
- Optional alerts: create restricted tabs named `Paid Orders` and `Notification Receipts` in a dedicated Google Sheet. Deploy `google-apps-script/Code.gs` as a web app with Script Properties `SPREADSHEET_ID`, `WEBHOOK_SECRET` and `OWNER_NOTIFICATION_EMAIL`. Set the deployment URL and matching secret in the app. Schedule an HTTPS POST to `/api/admin/retry-notifications` with `Authorization: Bearer <ADMIN_API_KEY>` and monitor `pendingRetry` and the outbox. The admin credential must be separate from the database key. Email and sheet retries are independent; an email may be duplicated if Google sends it but fails before recording the receipt. Before fulfillment, recheck refunds and current payment status in Supabase rather than acting on an alert alone.

## Known gaps

- The account modal remains a front-end mock; it does not authorize account order history.
- `npm run lint` runs the TypeScript check; ESLint is not yet configured in its flat format.
- **All photography is free-licensed stock, not yours.** It is legally clean
  (Pexels licence, commercial use, no attribution) but generic. `PHOTOS.md`
  lists every file, what it stands in for, and the priority order for
  replacing it. Start with the blue pea colour change.
- Legal copy in `/terms` is plain-language and deliberately modest, but it has
  not been reviewed by anyone qualified.
