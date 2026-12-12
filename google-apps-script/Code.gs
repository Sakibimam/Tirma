/**
 * TIRMA TEA - Google Sheets & Owner Email Notification Webhook
 * 
 * SETUP INSTRUCTIONS:
 * 1. Create a new Google Sheet (e.g., "Tirma Tea - Orders Log").
 * 2. Set Row 1 header columns:
 *    [Order Ref, Date, Customer Name, Email, Phone, Address, City, State, PIN, Packaging, Items, Subtotal, Discount, Shipping, Total (INR), Payment Status, Gateway Payment ID, Fulfillment Status, Courier Tracking]
 * 3. Go to Extensions > Apps Script.
 * 4. Paste this code into Code.gs.
 * 5. In Project Settings > Script Properties, add:
 *    - Property: WEBHOOK_SECRET
 *    - Value: (A secret passphrase, matching GOOGLE_SHEET_WEBHOOK_SECRET in .env.local)
 * 6. Click Deploy > New Deployment.
 *    - Select type: Web App.
 *    - Execute as: Me (your Google account).
 *    - Who has access: Anyone (required for server-to-server POST webhooks).
 * 7. Copy the Web App URL and paste it into GOOGLE_SHEET_WEBHOOK_URL in your .env.local.
 */

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return ContentService.createTextOutput(JSON.stringify({ error: "Missing payload" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var data = JSON.parse(e.postData.contents);

    // 1. Authenticate Request with Secret
    var scriptProperties = PropertiesService.getScriptProperties();
    var expectedSecret = scriptProperties.getProperty("WEBHOOK_SECRET");
    
    // If a secret is configured in Apps Script, enforce validation
    if (expectedSecret && data.secret !== expectedSecret) {
      return ContentService.createTextOutput(JSON.stringify({ error: "Unauthorized: Invalid secret" }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    // 2. Append or Update Order Row in Google Sheet (Deduplication on retry)
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    var orderRef = data.orderReference || ("ORD-" + data.orderId);
    var lastRow = sheet.getLastRow();
    var existingRowIndex = -1;

    if (lastRow > 1) {
      var existingRefs = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < existingRefs.length; i++) {
        if (existingRefs[i][0] == orderRef) {
          existingRowIndex = i + 2;
          break;
        }
      }
    }

    var rowValues = [
      orderRef,
      data.createdAt || new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      data.customerName || "N/A",
      data.customerEmail || "N/A",
      data.customerPhone || "N/A",
      data.shippingAddress || "N/A",
      data.city || "N/A",
      data.state || "",
      data.postalCode || "N/A",
      data.packaging || "Zero-Plastic Eco Box",
      data.itemsFormatted || "N/A",
      data.subtotal || 0,
      data.discountAmount || 0,
      data.shippingFee || 0,
      data.finalTotal || 0,
      data.paymentStatus || "PAID",
      data.gatewayPaymentId || "N/A",
      data.fulfillmentStatus || "Order Placed",
      data.trackingNumber || "Pending Dispatch"
    ];

    if (existingRowIndex > 0) {
      sheet.getRange(existingRowIndex, 1, 1, rowValues.length).setValues([rowValues]);
    } else {
      sheet.appendRow(rowValues);
    }

    // 3. Send Instant Email Alert to Owner (Independent failure tracking)
    var emailSent = false;
    var targetEmail = data.ownerEmail || Session.getActiveUser().getEmail();
    if (targetEmail) {
      try {
        var subject = "🍵 New Garden Consignment: #" + (data.orderReference || data.orderId) + " (₹" + Number(data.finalTotal || 0).toLocaleString('en-IN') + ")";
        
        var html = `
          <div style="font-family: Georgia, serif; max-width: 600px; margin: 0 auto; background: #FBF7F0; padding: 24px; border: 1px solid #E3D6C0; color: #33291F;">
            <h2 style="margin-top: 0; color: #33291F; border-bottom: 2px solid #5C5043; padding-bottom: 8px;">New Consignment Authorized</h2>
            <p style="font-size: 13px; color: #5C6E64;">A new order has been paid and confirmed on Tirma Tea.</p>
            
            <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
              <tr><td style="padding: 6px 0; color: #7A8E82; width: 140px;">Order Reference:</td><td style="font-weight: bold;">${data.orderReference}</td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Payment Reference:</td><td style="font-weight: bold; color: #5C5043;">${data.gatewayPaymentId}</td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Customer Name:</td><td>${data.customerName}</td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Customer Email:</td><td><a href="mailto:${data.customerEmail}">${data.customerEmail}</a></td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Customer Phone:</td><td>${data.customerPhone}</td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Destination:</td><td>${data.shippingAddress}, ${data.city} ${data.state ? data.state + ' ' : ''}- ${data.postalCode}</td></tr>
              <tr><td style="padding: 6px 0; color: #7A8E82;">Packaging Box:</td><td>${data.packaging === 'eco' ? 'Zero-Plastic Eco Box' : 'Washi Wrapped Gift Box'}</td></tr>
            </table>

            <h3 style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; border-top: 1px solid #E3D6C0; padding-top: 12px; margin-top: 16px; color: #33291F;">Reserved Harvests:</h3>
            <pre style="background: #ffffff; padding: 12px; border: 1px solid #E3D6C0; font-family: monospace; font-size: 12px; line-height: 1.5; white-space: pre-wrap; color: #33291F;">${data.itemsFormatted}</pre>

            <table style="width: 100%; margin-top: 16px; border-top: 1px solid #E3D6C0; padding-top: 12px; font-size: 13px;">
              <tr><td>Subtotal:</td><td style="text-align: right;">₹${Number(data.subtotal || 0).toLocaleString('en-IN')}</td></tr>
              ${data.discountAmount > 0 ? `<tr><td style="color: #B5643C;">Voucher Discount:</td><td style="text-align: right; color: #B5643C;">-₹${Number(data.discountAmount).toLocaleString('en-IN')}</td></tr>` : ''}
              <tr><td>Shipping:</td><td style="text-align: right;">${data.shippingFee === 0 ? 'Complimentary' : '₹' + data.shippingFee}</td></tr>
              <tr style="font-size: 16px; font-weight: bold; border-top: 1px solid #E3D6C0;">
                <td style="padding-top: 8px;">Total Investment:</td>
                <td style="padding-top: 8px; text-align: right; color: #33291F;">₹${Number(data.finalTotal || 0).toLocaleString('en-IN')}</td>
              </tr>
            </table>
          </div>
        `;

        MailApp.sendEmail({
          to: targetEmail,
          subject: subject,
          htmlBody: html
        });
        emailSent = true;
      } catch (emailErr) {
        console.error("Email notification error:", emailErr);
      }
    }

    return ContentService.createTextOutput(JSON.stringify({
      status: "success",
      orderReference: data.orderReference,
      sheetSynced: true,
      emailSent: emailSent
    })).setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
