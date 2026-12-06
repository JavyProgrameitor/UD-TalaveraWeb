
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';

import { CONFIG } from './descargar-fexfutbol.mjs';

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const FIXTURES_DIR = path.join(__dirname, 'fixtures');

function limpiarTexto(texto) {
  return texto.replace(/\s+/g, ' ').trim();
}

export function extraerEquiposGrupo($) {

  const equipos = new Map();

  const selector =
    'table.table-striped.table-hover ' +
    'a[href*="NFG_VisCompeticiones_Equipo"]' +
    '[href*="codequipo="]';

  $(selector).each((_, elemento) => {

    const enlace = $(elemento).attr('href');

    const url = new URL(
      enlace,
      CONFIG.baseUrl
    );

    const id = Number(
      url.searchParams.get('codequipo')
    );

    const nombre = limpiarTexto(
      $(elemento).text()
    );

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      !nombre
    ) {
      throw new Error('Equipo no válido');
    }

    if (equipos.has(id)) {
      throw new Error(`Equipo duplicado: ${id}`);
    }

    equipos.set(id, {

      id,
      nombre,
      esTalavera: id === CONFIG.equipo,
      urlCompeticiones: url.href,

    });

  });

  if (!equipos.size) {
    throw new Error('No se encontraron equipos');
  }

  if (!equipos.has(CONFIG.equipo)) {
    throw new Error('El Talavera no pertenece al grupo');
  }

  // Comprobar el número de equipos anunciado

  const resumen = limpiarTexto(
    $('.font_responsive').text()
  );

  const totalEsperado = resumen.match(
    /Equipos:\s*(\d+)/i
  );

  if (
    !totalEsperado ||
    equipos.size !== Number(totalEsperado[1])
  ) {
    throw new Error(
      'El número de equipos no coincide con el grupo'
    );
  }

  return {

    totalEquipos: equipos.size,
    equipos: Array.from(equipos.values()),

  };

}

async function main() {

  const archivo =
    process.argv[2] ?? 'grupo-copa.html';

  const buffer = await fs.readFile(
    path.join(FIXTURES_DIR, archivo)
  );

  const html = iconv.decode(
    buffer,
    'ISO-8859-15'
  );

  const $ = cheerio.load(html);

  const datos = extraerEquiposGrupo($);

  console.log(`\n=== ${archivo} ===\n`);

  console.table(
    datos.equipos.map(e => ({
      ID: e.id,
      Equipo: e.nombre,
      Talavera: e.esTalavera,
    }))
  );

  console.log('Total equipos:', datos.totalEquipos);

}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    fileURLToPath(import.meta.url)
) {

  main().catch(error => {

    console.error('Error:', error.message);
    process.exitCode = 1;

  });

}
