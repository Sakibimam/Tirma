# Tirma's Supabase guide

Supabase is Tirma's private order book. It stores what customers ordered, where to send it and whether payment was confirmed. Razorpay is the cashier: it collects the money and handles refunds. Supabase does not move money.

## What happens when someone pays?

```text
Customer clicks Pay
  -> Tirma saves the order and the items in Supabase as pending
  -> Razorpay opens its payment window
  -> Tirma checks Razorpay's confirmation against the saved order and amount
  -> Supabase shows paid only after Razorpay has collected the money
  -> Email and Google Sheets alerts wait to be sent, if you set up alerts
  -> You check the order, pack it and add real courier tracking when it ships
```

Razorpay can send a message directly to Tirma even after the customer closes the page. This is called a **webhook**. A failed attempt is not proof that a later attempt failed; it does not undo a successful payment. Customers can check their order with their order number and **private receipt code**. The code works for 30 days. Don't post it or ask the customer to send it in a public chat.

## What the tables mean

A table is like a spreadsheet; a row is one entry.

| Table | What one row means |
| --- | --- |
| `orders` | One checkout or older order. It has the order number, delivery details, price, payment status and delivery progress. `created_at` is when checkout started, not the time money was collected. |
| `order_items` | One line in an order: the tea, pack size, price per pack and quantity. `order_id` matches `orders.id`. |
| `payments` | One link to a Razorpay order in the new checkout, not one row per attempt. Look up `gateway_order_id` in Razorpay. `captured` means Razorpay collected the money. |
| `razorpay_events` | One recorded message from Razorpay. Repeat deliveries don't add extra rows. An outcome of `mismatch` needs a closer look. |
| `order_notification_outbox` | One email or Google Sheets alert queued for an order. A blank `snapshot_delivered_at` means the app hasn't recorded delivery. |
| `checkout_rate_limits` | One temporary counter that limits repeated checkout requests. You can ignore this table in day-to-day work. |

You may also see **Orders** and **Payments** with capital letters. Those are leftover tables from an earlier setup. They are kept untouched and the current website does not use them. For day-to-day work, use **orders** and **payments** in lowercase.

## See today's orders and payments

1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and open **Tirma's** project. Check the project name and project URL before you continue.
2. Click **Table Editor**, choose the `public` group of tables if asked, then open **orders**. Use **Filter** on `created_at` and sort it newest first. For exact India-time results, use the first query below. Filter `checkout_mode` to `live` for real orders; `test` means practice and a blank value means an older order.
3. Open **payments** and filter `order_id` to the `id` from the order row. The Razorpay order and payment IDs let you find the same transaction in Razorpay. The time on the payment row is when the link was saved; for money collected today, check Razorpay's payment dates.
4. Before shipping, check that this is a live order and `payment_status` is still `paid`. Also check `refunded_amount_paise`: a partial refund can leave the status as `paid`. Divide paise by 100 to get rupees. Ask whoever handles refunds before shipping an order with a partial refund.

### Copy-and-paste lookups

Open **SQL Editor → New query**, paste one example, then click **Run**. SQL is how you ask the database a question. These four queries only read; they don't change orders or show customer addresses.

**Live orders placed today in India that are currently paid:**

```sql
SELECT order_reference, total_amount AS total_rupees,
       refunded_amount_paise / 100.0 AS refunded_rupees, fulfillment_status
FROM public.orders
WHERE checkout_mode = 'live' AND payment_status = 'paid'
  AND (created_at AT TIME ZONE 'Asia/Kolkata')::date
      = (now() AT TIME ZONE 'Asia/Kolkata')::date
ORDER BY created_at DESC;
```

**Live orders still pending after 30 minutes:** some customers simply left checkout. This list is for checking, not a list of people to charge.

```sql
SELECT o.order_reference, o.created_at AT TIME ZONE 'Asia/Kolkata' AS started_ist,
       o.total_amount AS total_rupees, p.gateway_order_id
FROM public.orders o
LEFT JOIN public.payments p ON p.order_id = o.id AND p.gateway = 'razorpay'
WHERE o.checkout_mode = 'live' AND o.payment_status = 'pending'
  AND o.created_at < now() - interval '30 minutes'
ORDER BY o.created_at DESC
LIMIT 50;
```

**Razorpay records for live orders placed today:** this isn't a report of today's bank deposits.

```sql
SELECT o.order_reference, p.status, p.amount AS amount_rupees,
       p.gateway_order_id, p.gateway_payment_id
FROM public.payments p
JOIN public.orders o ON o.id = p.order_id
WHERE o.checkout_mode = 'live' AND p.gateway = 'razorpay'
  AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date
      = (now() AT TIME ZONE 'Asia/Kolkata')::date
ORDER BY o.created_at DESC;
```

**Recent Razorpay messages that didn't match the saved order:**

```sql
SELECT received_at AT TIME ZONE 'Asia/Kolkata' AS received_ist,
       gateway_order_id, event_id
FROM public.razorpay_events
WHERE outcome = 'mismatch'
ORDER BY received_at DESC
LIMIT 20;
```

## Which keys go where?

In Tirma's Supabase project, look for **Connect** for the project URL and **Project Settings → API Keys** for the keys. Add the values under the names below in the website host's private settings for the correct site and environment. For a local copy, use `.env.local`; never commit that file. Use a separate Supabase project and Razorpay test keys for practice.

| Website setting | What to put there |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Tirma's project URL, such as `https://your-project-id.supabase.co`. Not a password. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The public (publishable or legacy `anon`) key, if needed by the website's browser connection. It is not used to read private checkout records. |
| `SUPABASE_SERVICE_ROLE_KEY` | The private Supabase server key. It can read and change private records. Never add `NEXT_PUBLIC_` to its name. |

Never share the private server key, database password, Razorpay key secret, webhook secret, checkout token secret or admin key in email, chat, screenshots or Git. Keep them in the private website or service settings only. If a key is exposed, replace it and update the website settings; ask for help first if the checkout token secret was exposed because retries for existing orders can be affected. See the [website setup notes](../README.md#checkout-operations) for Razorpay and optional alerts.

## Get order alerts in Gmail and WhatsApp

Set up [Gmail and optional WhatsApp alerts](ORDER_ALERTS.md). These are private reminders for you, not messages to customers. Always check the current payment and refund status in Supabase before shipping.

## If something looks wrong

- **Customer says they paid, but Supabase says pending:** Look up the Razorpay order ID in the matching test or live dashboard. Check whether the money was collected and look at webhook delivery in Razorpay. Don't mark the order paid by hand, ask for another payment, or ship until you've checked what happened.
- **Refund, mismatch or duplicate charge:** Pause shipping. Compare the order number, amount and Razorpay IDs. Handle any refund in Razorpay, not by editing the order row. Ask the person who maintains Tirma to check that the update reached Supabase.
- **Paid, but no email or Sheets entry:** Check `order_notification_outbox`. Ask the person who runs the website to check the scheduled alert sender. A missing alert doesn't mean payment failed. Always use the current order status before shipping.
- **Need help?** Send the order number, Razorpay IDs and a short description to the person who maintains Tirma. Hide addresses, phone numbers, keys and receipt codes in screenshots.

## Apply the database update once

1. Confirm the project is for **Tirma**. The live project URL is `https://yexeizsicejgmehqlpvl.supabase.co`. Check it before making changes.
2. Start with a separate test project. For an existing live project, first confirm you have a recent backup and know who can restore it. A backup is a copy you can recover if something goes wrong.
3. Open [`supabase/APPLY_IN_SQL_EDITOR.sql`](../supabase/APPLY_IN_SQL_EDITOR.sql) from the matching Tirma release and copy the whole file, from the first comment to the final `COMMIT;`.
4. In that project's dashboard, click **SQL Editor → New query**. Paste the file, then click **Run**. Do not run individual pieces. If Supabase warns about changing rules, confirm again that this is the right project: the script replaces old order links and removes old browsing permissions, but it does not drop tables or delete order rows.
5. Wait for success. **“No rows returned” is normal** for this update. If you see an error, don't delete rows or run just part of the file. The changes are grouped so they are not saved if one step fails. For example, if existing items still point to the old **Orders** table, the update stops rather than guessing which orders they belong to. Share the error text with the person who maintains Tirma, without keys or customer details.
6. In **Table Editor**, refresh and look for the six tables listed above. Check that existing orders are still there. In your test setup, deploy the matching Tirma website changes after the database update, then try a test-mode payment and compare its status with Razorpay. Once that works, use the same order for live: database update first, website update second.

Use either this one-paste file or the repository's numbered database updates, not both. Pasting in SQL Editor does not record the numbered updates in Supabase's migration history (its list of applied updates). If you later switch to the numbered updates, ask the person maintaining the website to compare the database and reconcile that list first. Older orders stay in the order book, but the update doesn't make them verified orders with new receipt codes.
