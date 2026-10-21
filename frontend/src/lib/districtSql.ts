// SQL expressions that cut orders.customer_district ("Jawa Barat,Kota Bogor,Tanah Sareal") into its
// province and city parts. Pure strings, no DB: geoQueries.ts and cltvSql.ts both build on them, so
// the Geo Location page and CLTV's Kualitas Customer group a customer under the same name.

/**
 * The province segment, normalized. Two things need fixing in the raw value:
 *  - A trailing abbreviation in brackets. The export is inconsistent about it within a single
 *    province: "Nusa Tenggara Timur (NTT)" appears 2,408 times and plain "Nusa Tenggara Timur" 41
 *    times, "Aceh (NAD)" 1,644 against "Aceh" 4. Left alone these rank as separate provinces and
 *    neither one joins to the map.
 *  - Surrounding whitespace, which a handful of rows carry from the source spreadsheet.
 */
export function provinceSql(col: string): string {
  return `
  trim(
    CASE
      WHEN instr(substr(${col}, 1, instr(${col} || ',', ',') - 1), '(') > 0
      THEN substr(
        substr(${col}, 1, instr(${col} || ',', ',') - 1),
        1,
        instr(substr(${col}, 1, instr(${col} || ',', ',') - 1), '(') - 1
      )
      ELSE substr(${col}, 1, instr(${col} || ',', ',') - 1)
    END
  )`
}

/**
 * The city/regency segment — the second of the three parts.
 *
 * The "Kota "/"Kabupaten " prefix is kept. Kota Bogor and Kabupaten Bogor are different
 * administrative entities with different populations and different couriers serving them, and
 * collapsing them would merge two genuinely separate markets into one row.
 */
export function citySql(col: string): string {
  return `
  trim(
    CASE
      WHEN instr(substr(${col}, instr(${col}, ',') + 1), ',') > 0
      THEN substr(
        substr(${col}, instr(${col}, ',') + 1),
        1,
        instr(substr(${col}, instr(${col}, ',') + 1), ',') - 1
      )
      ELSE substr(${col}, instr(${col}, ',') + 1)
    END
  )`
}
