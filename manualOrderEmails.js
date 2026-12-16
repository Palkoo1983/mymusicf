import {invoiceBuyer} from './paymentSecurity.js';
export function manualOrderEmails({o,orderCode,expectedAmount,adminEmail,escapeHtml}) {
    const customer = o.email || "";
    const english = o.ui_language === "en";

    const hours = String(o.delivery_extra)==='6500' ? 6 : String(o.delivery_extra)==='3000' ? 24 : 48;
    const deliveryLabel = o.delivery_label || o.delivery || "48 óra";
    const pkg = (o.package || o.format || "basic").toString().toLowerCase();
    const format =
      pkg === "video" ? "MP4" : pkg === "premium" ? "WAV" : "MP3";

    const amount = expectedAmount;
    const safeDeliveryLabel = escapeHtml(english
      ? (o.delivery_extra === '6500' ? '6 hours' : o.delivery_extra === '3000' ? '24 hours' : '48 hours')
      : deliveryLabel);
    const safeEmail = escapeHtml(o.email || '');
    const safePackage = escapeHtml(o.package || o.format || '');
    const safeStyles = escapeHtml(o.styles || o.style || '');
    const safeVocal = escapeHtml(o.vocal || '');
    const safeLanguage = escapeHtml(o.language || '');
    const safeBrief = escapeHtml(o.brief || '').replace(/\n/g, '<br/>');

    const customerHtml = english ? `
      <h2>Thank you for your order!</h2>
      <p>Your payment has been verified. We will personally review your brief and create your package with AI assistance and human creative direction.</p>
      <ul><li><b>Your package:</b> 2 complete song versions in ${format} + PDF lyrics</li>
      <li><b>Delivery:</b> ${safeDeliveryLabel}</li><li>Paid: ${amount} HUF${o.__wheel ? ' (−'+o.__wheel+'%)' : ''}</li></ul>
      <p>Both versions and the PDF will arrive by email as attachments or download links within the selected deadline. Choose your favourite or use both under our Terms. For instrumental orders, the PDF contains the title and a personal message.</p>
      <p>Order ID: ${escapeHtml(orderCode)}</p><p>This email confirms your order and payment. We’ll email your invoice no later than when we deliver your song, within ${hours} hours.</p>
      <p>Questions? Contact info@enzenem.hu.<br>EnZenem.hu</p>
    ` : `
      <h2>Köszönjük a rendelésedet!</h2>
      <p>A fizetésedet ellenőriztük. A leírásodat személyesen átnézzük, és AI segítségével, emberi alkotói munkával készítjük el a csomagodat.</p>
      <ul><li><b>A csomagod:</b> 2 teljes dalváltozat ${format} formátumban + PDF-dalszöveg</li>
      <li><b>Kézbesítés:</b> ${safeDeliveryLabel}</li><li>Fizetve: ${amount} Ft${o.__wheel ? ' (−'+o.__wheel+'%)' : ''}</li></ul>
      <p>Mindkét változatot és a PDF-et e-mailben, mellékletként vagy letöltési linken kapod meg a választott határidőn belül. Válaszd a kedvencedet, vagy használd mindkettőt az ÁSZF szerint. Instrumentális rendelésnél a PDF a címet és a személyes üzenetet tartalmazza.</p>
      <p>Rendelésazonosító: ${escapeHtml(orderCode)}</p><p>Ez az e-mail a rendelésedet és a fizetésedet igazolja. A számlát ${hours} órán belül, legkésőbb a daloddal együtt küldjük e-mailben.</p>
      <p>Kérdésed van? Írj az info@enzenem.hu címre.<br>EnZenem.hu</p>
    `;

    let billing;
    try {
      const {buyerName,buyerAddress,buyerVat}=invoiceBuyer(o);
      billing = `<p>Számlázási név: ${escapeHtml(buyerName)}<br>Számlázási cím: ${escapeHtml(buyerAddress)}${buyerVat?'<br>Adószám: '+escapeHtml(buyerVat):''}</p>`;
    } catch {
      // A checkout started before the switch can still finish.
      billing = '<p><b>Hiányos számlázási adatok. Kérd be a vevőtől a hiányzó adatokat.</b></p>';
    }
    const adminHtml = `
    <h2>Új SIKERES fizetés – kézi feldolgozás</h2>
    <h3>Kézi számlázás szükséges a NAV Online Számlázóban</h3>
    <p>A weboldal nem állított ki számlát. Ellenőrizd most, kell-e előlegszámla. A végszámlát legkésőbb a dal átadásakor küldd el.</p>
    ${billing}
    <p>Bankkártyával fizetve: ${amount} Ft<br>Fizetés ellenőrizve (Budapest): ${new Date().toLocaleString('hu-HU',{timeZone:'Europe/Budapest'})}</p>
    <p><b>Elkészítendő: 2 dalváltozat a választott formátumban + végleges dalszöveg PDF-ben. Instrumentális kérésnél cím és személyes üzenet PDF-ben.</b></p>
    <ul>
      <li><b>E-mail:</b> ${safeEmail}</li>
      <li><b>Csomag:</b> ${safePackage} (${format})</li>
      <li><b>Kért cím:</b> ${escapeHtml(o.title || "")}</li>
      <li><b>Felület nyelve:</b> ${english ? "English" : "magyar"}</li>
      <li><b>Rendelésazonosító:</b> ${escapeHtml(orderCode)}</li>
      <li><b>Stílus:</b> ${safeStyles}</li>
      <li><b>Ének:</b> ${safeVocal}</li>
      <li><b>Nyelv:</b> ${safeLanguage}</li>
      <li><b>Kézbesítési idő:</b> ${safeDeliveryLabel}</li>
      ${o.__wheel ? '<li>Szerencsekerék: −' + o.__wheel + '%</li>' : ''}
      <li><b>Összeg:</b> ${amount} Ft</li>
    </ul>
    <p><b>Brief:</b><br/>${safeBrief}</p>
  `;

    const jobs = [];

    if (customer) {
      jobs.push({
        to: customer,
        subject: english ? "EnZenem – Order confirmation (payment successful)" : "EnZenem – Megrendelés visszaigazolás (sikeres fizetés)",
        html: customerHtml,
      });
    }

    jobs.push({
      to: adminEmail,
      subject: "EnZenem – Fizetett rendelés: kézi számlázás és dalkészítés",
      replyTo: customer,
      html: adminHtml,
    });

    return jobs;
}
