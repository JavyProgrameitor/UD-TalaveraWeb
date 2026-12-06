
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';

import { CONFIG } from './descargar-fexfutbol.mjs';

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const FIXTURES_DIR = path.join(
  __dirname,
  'fixtures'
);

// Limpiar espacios y saltos de línea

function limpiarTexto(texto) {

  return texto.replace(/\s+/g, ' ').trim();

}

// Convertir valores numéricos opcionales

function numeroOpcional(texto) {

  const valor = limpiarTexto(texto);

  if (!valor) return null;

  const numero = Number(valor);

  return Number.isInteger(numero) ? numero : null;

}

// Identificar el tipo de competición

function tipoCompeticion(nombre, grupo) {

  const texto = `${nombre} ${grupo}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  if (texto.includes('COPA')) {
    return 'copa';
  }

  if (texto.includes('ASCENSO')) {
    return 'ascenso';
  }

  if (texto.includes('PERMANENCIA')) {
    return 'permanencia';
  }

  if (texto.includes('ELIMINATORIA')) {
    return 'eliminatoria';
  }

  if (texto.includes('DIVISION')) {
    return 'liga';
  }

  return 'otra';

}

// Extraer las competiciones de una temporada

export function extraerCompeticiones(
  $,
  temporada = '2026/2027'
) {

  const competiciones = [];

  const temporadaHTML = temporada.replace('/', '-');

  const encabezado = $('h4.font-red').filter(
    (_, elemento) =>
      limpiarTexto($(elemento).text()) === temporadaHTML
  );

  if (encabezado.length !== 1) {

    throw new Error(
      `No se encontró la temporada ${temporada}`
    );

  }

  const tabla = encabezado.next('table');

  if (!tabla.length) {

    throw new Error(
      `No se encontró la tabla de ${temporada}`
    );

  }

  tabla.find('tr').each((_, fila) => {

    const celdas = $(fila).children('td');

    if (celdas.length !== 6) return;

    const enlaceCompeticion = celdas.eq(0)
      .find('a[href*="codcompeticion="]')
      .attr('href');

    const enlaceGrupo = celdas.eq(2)
      .find('a[href*="codgrupo="]')
      .attr('href');

    const enlaceFicha = celdas.eq(5)
      .find('a[href*="codgrupo="]')
      .attr('href');

    if (
      !enlaceCompeticion ||
      !enlaceGrupo ||
      !enlaceFicha
    ) {

      throw new Error(
        'Fila de competición incompleta'
      );

    }

    const urlCompeticion = new URL(
      enlaceCompeticion,
      CONFIG.baseUrl
    );

    const urlGrupo = new URL(
      enlaceGrupo,
      CONFIG.baseUrl
    );

    const urlFicha = new URL(
      enlaceFicha,
      CONFIG.baseUrl
    );

    const idCompeticion = Number(
      urlCompeticion.searchParams.get('codcompeticion')
    );

    const idGrupo = Number(
      urlGrupo.searchParams.get('codgrupo')
    );

    if (
      !Number.isSafeInteger(idCompeticion) ||
      !Number.isSafeInteger(idGrupo) ||
      idCompeticion <= 0 ||
      idGrupo <= 0 ||
      Number(urlFicha.searchParams.get('codgrupo')) !== idGrupo ||
      Number(urlFicha.searchParams.get('codequipo')) !== CONFIG.equipo
    ) {

      throw new Error(
        'Identificadores de competición no válidos'
      );

    }

    const nombre = limpiarTexto(
      celdas.eq(0).text()
    );

    const categoria = limpiarTexto(
      celdas.eq(1).text()
    );

    const grupo = limpiarTexto(
      celdas.eq(2).text()
    );

    competiciones.push({

      idCompeticion,
      idGrupo,

      nombre,
      categoria,
      grupo,

      tipo: tipoCompeticion(nombre, grupo),

      puntos: numeroOpcional(
        celdas.eq(3).text()
      ),

      posicion: numeroOpcional(
        celdas.eq(4).text()
      ),

      urlCompeticion: urlCompeticion.href,
      urlGrupo: urlGrupo.href,
      urlFicha: urlFicha.href,

    });

  });

  if (!competiciones.length) {

    throw new Error(
      `No se encontraron competiciones en ${temporada}`
    );

  }

  const identificadores = new Set(
    competiciones.map(
      c => `${c.idCompeticion}-${c.idGrupo}`
    )
  );

  if (identificadores.size !== competiciones.length) {

    throw new Error(
      'Se encontraron competiciones duplicadas'
    );

  }

  return {

    temporada,
    fuente: 'FEXFUTBOL',
    equipo: CONFIG.equipo,
    totalCompeticiones: competiciones.length,
    competiciones,

  };

}

// Prueba local con el HTML descargado

async function main() {

  const temporada =
    process.argv[2] ?? '2026/2027';

  const buffer = await fs.readFile(
    path.join(
      FIXTURES_DIR,
      'competiciones-talavera.html'
    )
  );

  const html = iconv.decode(
    buffer,
    'ISO-8859-15'
  );

  const $ = cheerio.load(html);

  const datos = extraerCompeticiones(
    $,
    temporada
  );

  console.log(
    `\n=== COMPETICIONES ${temporada} ===\n`
  );

  console.table(
    datos.competiciones.map(c => ({

      Competicion: c.nombre,
      Tipo: c.tipo,
      ID: c.idCompeticion,
      Grupo: c.idGrupo,
      Puntos: c.puntos,
      Posicion: c.posicion,

    }))
  );

  console.log(
    `Total competiciones: ${datos.totalCompeticiones}`
  );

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
