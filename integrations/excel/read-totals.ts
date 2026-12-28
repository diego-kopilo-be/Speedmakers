interface WorkshopTotals {
  skis: number;
  snowboards: number;
}

// Read only: leave all customer records, formulas and the existing export script unchanged.
function main(workbook: ExcelScript.Workbook): WorkshopTotals {
  const sheet = workbook.getWorksheet('Blad1');
  if (!sheet) throw new Error('Blad1 ontbreekt.');
  const used = sheet.getUsedRange(true);
  if (!used) throw new Error('Blad1 is leeg.');
  const rows = sheet.getRangeByIndexes(0, 0, used.getLastRow().getRowIndex() + 1, 3).getValues();
  const labels = rows[0].map(value => String(value).trim().toLowerCase());
  const totals = rows.filter((row, i) => i > 0 && String(row[0]).trim().toLowerCase() === 'totaal');
  if (labels[0] !== 'naam' || !labels[1].includes('ski') || !labels[2].includes('snowboard') || totals.length !== 1) {
    throw new Error('De totaallijn van Blad1 ontbreekt of de werkbladindeling is gewijzigd.');
  }
  const skis = totals[0][1];
  const snowboards = totals[0][2];
  if (typeof skis !== 'number' || typeof snowboards !== 'number' ||
      ![skis, snowboards].every(n => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Ongeldige aantallen in de totaallijn.');
  }
  return { skis, snowboards };
}
