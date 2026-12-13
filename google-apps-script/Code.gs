function jsonResult(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function sheetText(value) {
  var text = String(value == null ? '' : value);
  return /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
}

function htmlText(value) {
  var entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) { return entities[character]; });
}

function containsDelivery(sheet, key) {
  var rows = sheet.getLastRow();
  return rows > 0 && Boolean(sheet.getRange(1, 1, rows, 1).createTextFinder(key)
    .matchEntireCell(true).matchCase(true).findNext());
}

function doPost(e) {
  var lock;
  try {
    var settings = PropertiesService.getScriptProperties();
    var secret = settings.getProperty('WEBHOOK_SECRET');
    if (!secret || secret.length < 32 || !e || !e.postData || !e.postData.contents) return jsonResult({ success: false });
    var data = JSON.parse(e.postData.contents);
    if (data.secret !== secret || !/^TRM-[0-9a-f]{32}$/.test(data.orderReference)
        || (data.channel !== 'sheet' && data.channel !== 'email' && data.channel !== 'customer_email')
        || data.deliveryKey !== data.orderReference + ':' + data.channel) return jsonResult({ success: false });

    var spreadsheetId = settings.getProperty('SPREADSHEET_ID');
    if (!spreadsheetId) return jsonResult({ success: false });
    var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
    lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return jsonResult({ success: false });

    var testLabel = data.testMode === true ? 'TEST - DO NOT SHIP' : 'PAID';
    if (data.channel === 'sheet') {
      var orders = spreadsheet.getSheetByName('Paid Orders');
      if (!orders) return jsonResult({ success: false });
      if (!containsDelivery(orders, data.deliveryKey)) {
        orders.appendRow([
          data.deliveryKey, data.orderReference, data.createdAt, testLabel, data.customerName,
          data.customerEmail, data.customerPhone, data.shippingAddress, data.city, data.state, data.postalCode,
          data.packaging, data.items, data.total,
        ].map(sheetText));
      }
    } else {
      var customer = data.channel === 'customer_email';
      var recipient = customer && !data.testMode ? data.customerEmail : settings.getProperty('OWNER_NOTIFICATION_EMAIL');
      var ledger = spreadsheet.getSheetByName('Notification Receipts');
      if (!ledger || !recipient || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(recipient)) return jsonResult({ success: false });
      if (customer && !/^https:\/\/[^\s/#]+\/orders#reference=TRM-[0-9a-f]{32}&receipt=[A-Za-z0-9_-]{43}$/.test(data.receiptLink)) {
        return jsonResult({ success: false });
      }
      if (!containsDelivery(ledger, data.deliveryKey)) {
        MailApp.sendEmail({
          to: recipient,
          subject: testLabel + ': Tirma order ' + data.orderReference,
          body: customer ? 'Thank you for your order. View your private receipt: ' + data.receiptLink
            : 'Check the protected order database before fulfillment.',
          htmlBody: customer ? '<p>Thank you for your order.</p><p><a href="' + htmlText(data.receiptLink)
            + '">View your private receipt and tracking</a></p>' : '<p>' + testLabel + ': ' + data.orderReference + '</p><p>Customer: '
            + htmlText(data.customerName) + '</p><p>Items: ' + htmlText(data.items)
            + '</p><p>Check the protected order database before fulfillment.</p>',
        });
        ledger.appendRow([data.deliveryKey, new Date()]);
      }
    }
    SpreadsheetApp.flush();
    return jsonResult({ success: true, channel: data.channel, deliveryKey: data.deliveryKey });
  } catch (error) {
    return jsonResult({ success: false });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}
