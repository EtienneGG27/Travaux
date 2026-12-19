// Facture électronique : génération du XML « Cross Industry Invoice » (CII, norme EN 16931),
// le format structuré embarqué dans un Factur-X et accepté par les plateformes agréées (PA).
// Réforme : depuis le 1er septembre 2026 toutes les entreprises doivent pouvoir RECEVOIR des factures
// électroniques via une plateforme agréée ; les TPE/PME devront les ÉMETTRE au 1er septembre 2027.
// Ici on produit le XML (profil EN 16931) et une version imprimable ; la transmission passe par la
// plateforme agréée choisie par l'artisan (connecteur à brancher dans lib/einvoice-pa.js le moment venu).
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const d8 = s => String(s).slice(0, 10).replace(/-/g, '');
const a2 = n => (Math.round(n * 100) / 100).toFixed(2);
const UNIT = { 'm²': 'MTK', ml: 'MTR', m: 'MTR', h: 'HUR', forfait: 'C62', u: 'C62' };

// inv : facture (lignes avec vat), seller : artisan (users), buyer : pro_clients
function ciiXml(inv, seller, buyer) {
  const lines = inv.lines;
  const byRate = {};
  lines.forEach(l => { const r = l.vat; byRate[r] = byRate[r] || { base: 0 }; byRate[r].base += l.qty * l.price; });
  const siren = String(seller.siret || '').replace(/\s/g, '').slice(0, 9);
  const typeCode = inv.kind === 'acompte' ? '386' : inv.kind === 'avoir' ? '381' : '380';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:BusinessProcessSpecifiedDocumentContextParameter><ram:ID>A1</ram:ID></ram:BusinessProcessSpecifiedDocumentContextParameter>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${esc(inv.number)}</ram:ID>
    <ram:TypeCode>${typeCode}</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">${d8(inv.issued_on)}</udt:DateTimeString></ram:IssueDateTime>
    <ram:IncludedNote><ram:Content>Catégorie d'opération : ${inv.operation === 'mixte' ? 'livraison de biens et prestation de services' : inv.operation === 'biens' ? 'livraison de biens' : 'prestation de services'}${inv.vat_on_debits ? ' — option pour le paiement de la TVA d’après les débits' : ''}</ram:Content><ram:SubjectCode>AAI</ram:SubjectCode></ram:IncludedNote>
    <ram:IncludedNote><ram:Content>Pénalités de retard : 3 fois le taux d'intérêt légal. Indemnité forfaitaire pour frais de recouvrement : 40 €. Pas d'escompte pour paiement anticipé.</ram:Content><ram:SubjectCode>PMT</ram:SubjectCode></ram:IncludedNote>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
${lines.map((l, i) => `    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct><ram:Name>${esc(l.label)}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${a2(l.price)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${UNIT[l.unit] || 'C62'}">${l.qty}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${l.vat}</ram:RateApplicablePercent></ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${a2(l.qty * l.price)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`).join('\n')}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${esc(seller.siret_name || seller.company)}</ram:Name>
        <ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${siren}</ram:ID></ram:SpecifiedLegalOrganization>
        <ram:PostalTradeAddress><ram:LineOne>${esc(seller.company_address || seller.base_city || '')}</ram:LineOne><ram:PostcodeCode>${esc(seller.base_postal_code || '')}</ram:PostcodeCode><ram:CountryID>FR</ram:CountryID></ram:PostalTradeAddress>
        <ram:URIUniversalCommunication><ram:URIID schemeID="0225">${siren}</ram:URIID></ram:URIUniversalCommunication>
        ${seller.vat_number ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${esc(seller.vat_number)}</ram:ID></ram:SpecifiedTaxRegistration>` : ''}
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>${esc(buyer.name)}</ram:Name>
        ${buyer.siren ? `<ram:SpecifiedLegalOrganization><ram:ID schemeID="0002">${esc(buyer.siren)}</ram:ID></ram:SpecifiedLegalOrganization>` : ''}
        <ram:PostalTradeAddress><ram:LineOne>${esc(buyer.address || '')}</ram:LineOne><ram:CountryID>FR</ram:CountryID></ram:PostalTradeAddress>
        ${buyer.siren ? `<ram:URIUniversalCommunication><ram:URIID schemeID="0225">${esc(buyer.siren)}</ram:URIID></ram:URIUniversalCommunication>` : ''}
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      ${seller.iban ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${esc(seller.iban.replace(/\s/g, ''))}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>` : ''}
${Object.entries(byRate).map(([rate, v]) => `      <ram:ApplicableTradeTax><ram:CalculatedAmount>${a2(v.base * rate / 100)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>${a2(v.base)}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode>${inv.vat_on_debits ? '' : '<ram:DueDateTypeCode>72</ram:DueDateTypeCode>'}<ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join('\n')}
      <ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime><udt:DateTimeString format="102">${d8(inv.due_on)}</udt:DateTimeString></ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${a2(inv.total_ht)}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${a2(inv.total_ht)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="EUR">${a2(inv.total_vat)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${a2(inv.total_ttc)}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${a2(inv.status === 'payee' ? 0 : inv.total_ttc)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

// Mentions obligatoires manquantes (règles actuelles + nouvelles mentions de la réforme)
function missingMentions(inv, seller, buyer) {
  const m = [];
  if (!seller.siret) m.push('SIRET du vendeur');
  if (!(seller.company_address || seller.base_city)) m.push('Adresse du vendeur');
  if (!buyer.address) m.push('Adresse du client');
  if (buyer.is_company && !buyer.siren) m.push('SIREN du client professionnel (obligatoire avec la réforme)');
  if (!inv.lines.length) m.push('Au moins une ligne');
  return m;
}
module.exports = { ciiXml, missingMentions };
