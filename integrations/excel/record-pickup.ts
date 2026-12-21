interface Pickup {
  reference: string;
  name: string;
  skis: number;
  snowboards: number;
}

function main(workbook: ExcelScript.Workbook, payload: string): string {
  const { reference, name, skis, snowboards } = JSON.parse(payload) as Pickup;
  const customer = typeof name === 'string' ? name.trim() : '';
  if (!/^SM-[0-9]+$/.test(reference) || !customer || customer.length > 120 ||
      ![skis, snowboards].every(n => Number.isInteger(n) && n >= 0 && n <= 100) || skis + snowboards === 0) {
    throw new Error('Ongeldige afhalingsgegevens.');
  }
  const sheet = workbook.getWorksheet('Blad1');
  if (!sheet) throw new Error('Blad1 ontbreekt.');
  const used = sheet.getUsedRange(true);
  if (!used) throw new Error('Blad1 is leeg.');
  const rows = sheet.getRangeByIndexes(0, 0, used.getLastRow().getRowIndex() + 1, 10).getValues();
  const labels = rows[0].map(value => String(value).trim().toLowerCase());
  const total = rows.findIndex((row, i) => i > 0 && String(row[0]).trim().toLowerCase() === 'totaal');
  if (labels[0] !== 'naam' || !labels[1].includes('ski') || !labels[2].includes('snowboard') || total < 3) {
    throw new Error('De werkbladindeling is gewijzigd. Controleer Blad1.');
  }

  const keyHeader = 'SpeedmakersRef';
  if (rows[0][9] !== keyHeader && rows.some(row => row[9] !== '')) {
    throw new Error('Kolom J is al in gebruik.');
  }
  const priceFormula = sheet.getRange('E2').getFormulaR1C1();
  if (!priceFormula.startsWith('=')) throw new Error('De prijsformule in E2 ontbreekt.');
  if (reference === 'SM-0') return reference;

  let rowIndex = rows.findIndex((row, i) => i > 0 && i < total && row[9] === reference);
  if (rowIndex >= 0) {
    const existing = rows[rowIndex];
    if (existing[0] === customer && existing[1] === skis && existing[2] === snowboards) return reference;
    if (existing.slice(0, 4).some(value => value !== '')) throw new Error('De bestaande Excel-rij wijkt af.');
  } else {
    rowIndex = 1;
    for (let i = total - 1; i > 0; i--) {
      if (rows[i].slice(0, 4).some(value => value !== '') || rows[i][9] !== '') {
        rowIndex = i + 1;
        break;
      }
    }
    if (rowIndex === total) {
      // Insert within the existing SUM range so the totals extend automatically.
      rowIndex--;
      sheet.getCell(rowIndex, 0).getEntireRow().insert(ExcelScript.InsertShiftDirection.down);
      sheet.getRangeByIndexes(rowIndex, 0, 1, 10).copyFrom(
        sheet.getRangeByIndexes(rowIndex - 1, 0, 1, 10), ExcelScript.RangeCopyType.formats);
    }
    sheet.getRange('J1').setValue(keyHeader);
    sheet.getRange('J:J').setColumnHidden(true);
    // Reserve the reference before writing the values, so a retry uses the same row.
    sheet.getCell(rowIndex, 9).setValue(reference);
  }

  const price = sheet.getCell(rowIndex, 4);
  if (price.getFormula() === '') price.setFormulaR1C1(priceFormula);
  const textName = /^[=+@'-]/.test(customer) ? "'" + customer : customer;
  sheet.getRangeByIndexes(rowIndex, 0, 1, 3).setValues([[textName, skis, snowboards]]);
  return reference;
}
