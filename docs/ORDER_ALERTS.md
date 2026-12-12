# Get a message when a Tirma order is paid

**Use Gmail as your main alert.** Tirma uses the Google account you already have. WhatsApp is an optional extra for your own number. You do not need WhatsApp for orders or payments to work.

## 1. Set up Gmail

If Gmail alerts already arrive, keep your existing setup and skip to WhatsApp.

1. Sign in to the Google account you want to send the alerts from. Create a private Google Sheet with two tabs named exactly **Paid Orders** and **Notification Receipts**. Keep sharing set to **Restricted**.
2. In that sheet, choose **Extensions → Apps Script**. Replace the sample code with [Tirma's script](../google-apps-script/Code.gs) and save it.
3. In Apps Script, open **Project Settings → Script Properties** and add these three entries:
   - `SPREADSHEET_ID`: the part of your Google Sheet link between `/d/` and `/edit`.
   - `OWNER_NOTIFICATION_EMAIL`: the Gmail address that should receive the alerts.
   - `WEBHOOK_SECRET`: a random password of at least 32 characters. Save it privately; the website needs the same value.
4. Choose **Deploy → New deployment → Web app**. Choose **Execute as: Me** and **Who has access: Anyone** so the website can reach it without signing into Google. Approve the Google permissions and copy the web app URL ending in `/exec`. The script checks the private password before it accepts an alert. This does not make your Sheet public.
5. In your website host's private settings, set `GOOGLE_SHEET_WEBHOOK_URL` to the web app URL and `GOOGLE_SHEET_WEBHOOK_SECRET` to the same password you entered in Apps Script. Set `ADMIN_API_KEY` to a different random password of at least 32 characters.
6. Ask whoever runs your website to [schedule the alert sender](../README.md#checkout-operations) if it isn't already running. It checks for paid orders and sends the alerts; they may not arrive the instant a customer pays.

## 2. Add WhatsApp as an optional copy

[CallMeBot's free WhatsApp service](https://www.callmebot.com/blog/free-api-whatsapp-messages/) is a third-party service meant for **personal use only**. It sends to your own WhatsApp number, not customers or groups. Check that the service permits your use before enabling it. It can be full or delayed, so keep Gmail as the reliable copy.

1. Open the **Setup** section on CallMeBot's page. Save the bot number shown there in your contacts. When checked, CallMeBot said new sign-ups were full and hid the number. If it's still hidden, leave WhatsApp off and check the page again in a few days. Gmail still works.
2. Once the number is available, send the new contact this exact WhatsApp message: **I allow callmebot to send me messages**
3. Wait for the reply that says the API is activated. It includes your private API key (the password that lets Tirma send an alert). If nothing comes after two minutes, CallMeBot says to wait 24 hours before trying again.
4. In your website host's private settings, add:
   - `CALLMEBOT_WHATSAPP_PHONE`: **your own** WhatsApp number with the country code, starting with `+` and with no spaces. For India, that means `+91` followed by your number. Do not enter the bot's number here.
   - `CALLMEBOT_WHATSAPP_API_KEY`: the key the bot sent you.
5. Redeploy or restart the website if your host requires that for settings to take effect. Keep the number and key out of chat, screenshots, and Git. Leave both settings blank to turn WhatsApp off.

Tirma tries WhatsApp once after Gmail delivery is recorded. The message includes only the order number, customer name, total, number of packs and city; those details go through CallMeBot. It does not include the customer's full address, email, or phone number. If WhatsApp is unavailable, no order or email is affected, and Tirma doesn't retry WhatsApp to avoid duplicates.

## Test before taking real payments

Place a Razorpay **test** order and confirm it says paid in Supabase. Then check Gmail and, if configured, WhatsApp. Test alerts say **TEST – DO NOT SHIP**. Use Supabase to check the actual order, even if the messages have arrived.
