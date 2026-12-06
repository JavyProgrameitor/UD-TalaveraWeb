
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

function normalizar(texto) {
  return limpiarTexto(texto)
    .normalize('NFC')
    .toUpperCase();
}

// Extraer fecha y hora del encuentro

function extraerFechaHora(texto) {

  const fecha = texto.match(
    /(\d{2})-(\d{2})-(\d{4})/
  );

  const hora = texto.match(
    /\b(\d{2}:\d{2})\b/
  );

  return {
    fecha: fecha
      ? `${fecha[3]}-${fecha[2]}-${fecha[1]}`
      : null,

    hora: hora ? hora[1] : null,
  };

}

// Extraer información de la ronda

function extraerRonda(texto) {

  const ronda = limpiarTexto(texto);

  const fase = ronda
    .replace(/\s*\((ida|vuelta)\)\s*$/i, '')
    .trim();

  let tipoPartido = 'sin-especificar';

  if (/\(ida\)/i.test(ronda)) {
    tipoPartido = 'ida';
  }

  if (/\(vuelta\)/i.test(ronda)) {
    tipoPartido = 'vuelta';
  }

  return {
    ronda,
    fase,
    tipoPartido,
  };

}


function calcularGlobales(partidos) {

  const eliminatorias = new Map();

  for (const partido of partidos) {

    if (
      partido.tipoPartido !== 'ida' &&
      partido.tipoPartido !== 'vuelta'
    ) {
      continue;
    }

    const rival = partido.esLocal
      ? partido.visitante.nombre
      : partido.local.nombre;

    const clave = normalizar(
      `${partido.fase}|${rival}`
    );

    if (!eliminatorias.has(clave)) {

      eliminatorias.set(clave, {
        fase: partido.fase,
        rival,
        ida: null,
        vuelta: null,
      });

    }

    const eliminatoria = eliminatorias.get(clave);

    if (eliminatoria[partido.tipoPartido]) {
      throw new Error(
        `Partido duplicado: ${clave}`
      );
    }

    eliminatoria[partido.tipoPartido] = partido;

  }

  return Array.from(eliminatorias.values()).map(e => {

    const completa = Boolean(
      e.ida?.tieneResultado &&
      e.vuelta?.tieneResultado
    );

    let golesTalavera = null;
    let golesRival = null;
    let estado = 'pendiente';

    if (completa) {

      golesTalavera = 0;
      golesRival = 0;

      for (const partido of [e.ida, e.vuelta]) {

        golesTalavera += partido.esLocal
          ? partido.local.goles
          : partido.visitante.goles;

        golesRival += partido.esLocal
          ? partido.visitante.goles
          : partido.local.goles;

      }

      if (golesTalavera > golesRival) {
        estado = 'global-favorable';
      } else if (golesTalavera < golesRival) {
        estado = 'global-desfavorable';
      } else {
        estado = 'global-empatado';
      }

    }

    return {
      fase: e.fase,
      rival: e.rival,
      completa,
      golesTalavera,
      golesRival,
      estado,
    };

  });

}

// Extractor común de eliminatorias

export function extraerEliminatorias($) {

  const equipo = limpiarTexto(
    $('h4.la_roja_regular_titulo1').first().text()
  );

  if (normalizar(equipo) !== 'U.D. TALAVERA "A"') {
    throw new Error('La ficha no pertenece al Talavera');
  }

  const cabecera = $('h4.la_roja_regular_titulo1')
    .first()
    .next('h5');

  const nombreCompeticion = limpiarTexto(
  cabecera.contents()
    .toArray()
    .find(nodo =>
      nodo.type === 'text' &&
      limpiarTexto(nodo.data)
    )?.data ?? ''
);

if (!nombreCompeticion) {
  throw new Error('Nombre de competición no encontrado');
}

  const temporadaEncontrada = cabecera.text().match(
    /(\d{4})-(\d{4})/
  );

  if (!temporadaEncontrada) {
    throw new Error('No se encontró la temporada');
  }

  const temporada =
    `${temporadaEncontrada[1]}/${temporadaEncontrada[2]}`;

  const tabla = $(
    'table.table-bordered.table-striped.table-hover'
  ).filter((_, elemento) => {

    const cabeceraTabla = limpiarTexto(
      $(elemento).find('thead').text()
    );

    return cabeceraTabla.includes('Casa/Fuera') &&
           cabeceraTabla.includes('Resultado');

  });

  if (tabla.length !== 1) {
    throw new Error('Tabla de eliminatorias no encontrada');
  }

  const partidos = [];

  tabla.find('tr').each((_, fila) => {

    const celdas = $(fila).children('td');

    if (!celdas.length) return;

    if (celdas.length !== 3) {
      throw new Error('Estructura de partido desconocida');
    }

    const ronda = extraerRonda(
      celdas.eq(0).text()
    );

    const datosPartido = celdas.eq(1).find('h5');

    if (datosPartido.length < 2) {
      throw new Error('Datos del partido incompletos');
    }

    const nombreLocal = limpiarTexto(
      datosPartido.eq(0).text()
    );

    const nombreVisitante = limpiarTexto(
      datosPartido.eq(1).text()
    );

    const esLocal =
      normalizar(nombreLocal) === normalizar(equipo);

    const esVisitante =
      normalizar(nombreVisitante) === normalizar(equipo);

    if (esLocal === esVisitante) {
      throw new Error('No se pudo identificar al Talavera');
    }

    const fechaHora = extraerFechaHora(
      datosPartido.eq(2).text()
    );

    const marcador = limpiarTexto(
      celdas.eq(2).find('h5 span').first().text()
    );

    const resultado = marcador.match(
      /^(\d+)\s*-\s*(\d+)$/
    );

    const estadoFederativo = limpiarTexto(
      celdas.eq(2).find('span[title]').first().text()
    );

    if (!resultado && (/\d/.test(marcador) ||
        /^[GEP]$/.test(estadoFederativo))) {
      throw new Error(`Marcador desconocido: ${marcador}`);
    }

    const golesLocal = resultado
      ? Number(resultado[1])
      : null;

    const golesVisitante = resultado
      ? Number(resultado[2])
      : null;

    let estado = 'pendiente';

    if (resultado) {

      const golesTalavera = esLocal
        ? golesLocal
        : golesVisitante;

      const golesRival = esLocal
        ? golesVisitante
        : golesLocal;

      if (golesTalavera > golesRival) {
        estado = 'victoria';
      } else if (golesTalavera < golesRival) {
        estado = 'derrota';
      } else {
        estado = 'empate';
      }

    }

    partidos.push({

      ...ronda,
      ...fechaHora,

      local: {
        id: esLocal ? CONFIG.equipo : null,
        nombre: nombreLocal,
        goles: golesLocal,
      },

      visitante: {
        id: esVisitante ? CONFIG.equipo : null,
        nombre: nombreVisitante,
        goles: golesVisitante,
      },

      esLocal,
      tieneResultado: Boolean(resultado),
      estado,
      estadoFederativo: estadoFederativo || null,

    });

  });

  if (!partidos.length) {
    throw new Error('No se encontraron partidos');
  }

  return {

    temporada,
    competicion: nombreCompeticion,
    fuente: 'FEXFUTBOL',
    equipo: CONFIG.equipo,

    totalPartidos: partidos.length,

    partidosDisputados: partidos.filter(
      p => p.tieneResultado
    ).length,

    partidosPendientes: partidos.filter(
      p => !p.tieneResultado
    ).length,

        partidos,

         eliminatorias: calcularGlobales(partidos),


  };

}

// Prueba local

async function main() {

  const archivo =
    process.argv[2] ?? 'copa-talavera.html';

  const buffer = await fs.readFile(
    path.join(FIXTURES_DIR, archivo)
  );

  const html = iconv.decode(
    buffer,
    'ISO-8859-15'
  );

  const $ = cheerio.load(html);

  const datos = extraerEliminatorias($);

  console.log(`\n=== ${archivo} ===\n`);

  console.log('Temporada:', datos.temporada);

  console.table(
    datos.partidos.map(p => ({

      Ronda: p.ronda,
      Tipo: p.tipoPartido,
      Fecha: p.fecha,
      Hora: p.hora,
      Local: p.local.nombre,
      GL: p.local.goles,
      GV: p.visitante.goles,
      Visitante: p.visitante.nombre,
      Estado: p.estado,

    }))
  );

  console.log('Total partidos:', datos.totalPartidos);
  console.log('Disputados:', datos.partidosDisputados);
  console.log('Pendientes:', datos.partidosPendientes);

  if (datos.eliminatorias.length) {

  console.log('\n=== RESULTADOS GLOBALES ===\n');

  console.table(datos.eliminatorias);

}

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
