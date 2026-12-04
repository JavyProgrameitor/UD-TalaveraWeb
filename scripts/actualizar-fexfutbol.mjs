
import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { fileURLToPath } from 'node:url';

// Directorios
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const DATA_DIR = path.join(__dirname, '../src/data');

// Configuración federativa
const CONFIG = {
  temporada: 22,
  competicion: 22923449,
  grupo: 22923451,
  equipo: 2175,
  baseUrl: 'https://www.fexfutbol.com',
};

// Cargar HTML local
async function cargarHTML(nombreArchivo) {
  const ruta = path.join(FIXTURES_DIR, nombreArchivo);
  const buffer = await fs.readFile(ruta);
  const html = iconv.decode(buffer, 'ISO-8859-15');

  return cheerio.load(html);
}

// Limpiar texto
function limpiarTexto(texto) {
  return texto.replace(/\s+/g, ' ').trim();
}

// Guardar JSON
async function guardarJSON(nombreArchivo, datos) {
  await fs.mkdir(DATA_DIR, { recursive: true });

  const ruta = path.join(DATA_DIR, nombreArchivo);

  await fs.writeFile(
    ruta,
    JSON.stringify(datos, null, 2) + '\n',
    'utf8'
  );

  console.log(`Archivo generado: ${ruta}`);
}

// Extraer clasificación
async function extraerClasificacion() {
  const $ = await cargarHTML('clasificacion-actual.html');
  const tabla = $('#CL_Detalle table');

  if (!tabla.length) {
    throw new Error('No se ha encontrado la clasificación');
  }

  const equipos = [];

  tabla.find('tr').each((_, fila) => {
    const celdas = $(fila).children('td');

    if (celdas.length !== 16) return;

    const texto = (i) => limpiarTexto(celdas.eq(i).text());

    const numero = (i) => {
      const valor = texto(i);

      if (!/^-?\d+$/.test(valor)) {
        throw new Error(`Valor numérico incorrecto: ${valor}`);
      }

      return Number(valor);
    };

    // Identificador federativo
    const enlace = celdas.eq(2).find('a').attr('href');

    if (!enlace) {
      throw new Error(`Equipo sin enlace: ${texto(2)}`);
    }

    const url = new URL(enlace, CONFIG.baseUrl);
    const codigo = url.searchParams.get('codequipo');

    if (!codigo || !/^\d+$/.test(codigo)) {
      throw new Error(`Equipo sin identificador: ${texto(2)}`);
    }

    const id = Number(codigo);

    const equipo = {
      id,
      posicion: numero(1),
      nombre: texto(2),
      puntos: numero(3),

      partidosJugados: numero(4) + numero(8),
      ganados: numero(5) + numero(9),
      empatados: numero(6) + numero(10),
      perdidos: numero(7) + numero(11),

      golesFavor: numero(12),
      golesContra: numero(13),
      diferenciaGoles: numero(12) - numero(13),

      casa: {
        jugados: numero(4),
        ganados: numero(5),
        empatados: numero(6),
        perdidos: numero(7),
      },

      fuera: {
        jugados: numero(8),
        ganados: numero(9),
        empatados: numero(10),
        perdidos: numero(11),
      },

      ultimosResultados: texto(14).split(/\s+/).filter(Boolean),
      sancion: numero(15),
      esTalavera: id === CONFIG.equipo,
    };

    equipos.push(equipo);
  });

  // Validaciones
  if (equipos.length !== 14) {
    throw new Error(
      `Se esperaban 14 equipos y se encontraron ${equipos.length}`
    );
  }

  if (new Set(equipos.map(e => e.id)).size !== equipos.length) {
    throw new Error('Se han encontrado equipos duplicados');
  }

  if (!equipos.some(e => e.esTalavera)) {
    throw new Error('No se ha encontrado al UD Talavera');
  }

  for (const equipo of equipos) {
    if (
      equipo.partidosJugados !==
      equipo.ganados + equipo.empatados + equipo.perdidos
    ) {
      throw new Error(`Partidos incoherentes: ${equipo.nombre}`);
    }
  }

  // Detectar jornada desde el enlace al calendario
  const enlaceCalendario = $(
    '#CL_Detalle a[href*="NFG_VisCalendario_Vis"]'
  ).first().attr('href');

  if (!enlaceCalendario) {
    throw new Error('No se ha podido identificar la jornada');
  }

  const jornada = Number(
    new URL(enlaceCalendario, CONFIG.baseUrl)
      .searchParams.get('CodJornada')
  );

  if (!Number.isInteger(jornada) || jornada < 1 || jornada > 26) {
    throw new Error('Jornada incorrecta');
  }

  const clasificacion = {
    temporada: '2026/2027',
    competicion: 'Liga Alma - Primera División Extremeña',
    grupo: 5,
    jornada,
    fuente: 'FEXFUTBOL',
    equipos,
  };

  console.table(
    equipos.map(e => ({
      Pos: e.posicion,
      Equipo: e.nombre,
      PJ: e.partidosJugados,
      G: e.ganados,
      E: e.empatados,
      P: e.perdidos,
      GF: e.golesFavor,
      GC: e.golesContra,
      DG: e.diferenciaGoles,
      Pts: e.puntos,
    }))
  );

  await guardarJSON('clasificacion.json', clasificacion);

  return clasificacion;
}


async function extraerResultados(jornada) {
  const $ = await cargarHTML('clasificacion-actual.html');

  const partidos = [];

  $('table.table-hover tr').each((_, fila) => {
    const celdas = $(fila).children('td');

    if (celdas.length !== 3) return;

    const local = celdas.eq(0).find('a[href*="Codigo_Equipo="]');
    const visitante = celdas.eq(2).find('a[href*="Codigo_Equipo="]');

    if (!local.length || !visitante.length) return;

    const urlLocal = new URL(local.attr('href'), CONFIG.baseUrl);
    const urlVisitante = new URL(visitante.attr('href'), CONFIG.baseUrl);

    const idLocal = Number(
      urlLocal.searchParams.get('Codigo_Equipo')
    );

    const idVisitante = Number(
      urlVisitante.searchParams.get('Codigo_Equipo')
    );

    const marcador = limpiarTexto(
      celdas.eq(1).find('h4').text()
    );

    const resultado = marcador.match(/^(\d+)\s*-\s*(\d+)$/);

    const enlacePartido = celdas.eq(1)
      .find('a[href*="CodActa="]')
      .attr('href');

    const idPartido = enlacePartido
      ? Number(
        new URL(enlacePartido, CONFIG.baseUrl)
          .searchParams.get('CodActa')
      )
      : null;

    const partido = {
      id: idPartido,
      jornada,

      local: {
        id: idLocal,
        nombre: limpiarTexto(local.text()),
        goles: resultado ? Number(resultado[1]) : null,
      },

      visitante: {
        id: idVisitante,
        nombre: limpiarTexto(visitante.text()),
        goles: resultado ? Number(resultado[2]) : null,
      },

      tieneResultado: Boolean(resultado),

      esTalavera:
        idLocal === CONFIG.equipo ||
        idVisitante === CONFIG.equipo,
    };

    partidos.push(partido);
  });

  if (partidos.length !== 7) {
    throw new Error(
      `Se esperaban 7 partidos y se encontraron ${partidos.length}`
    );
  }

  console.log('\n=== RESULTADOS ===\n');

  console.table(
    partidos.map(p => ({
      Local: p.local.nombre,
      GL: p.local.goles,
      GV: p.visitante.goles,
      Visitante: p.visitante.nombre,
    }))
  );

  const datos = {
    temporada: '2026/2027',
    jornada,
    fuente: 'FEXFUTBOL',
    partidos,
  };

  await guardarJSON('resultados.json', datos);

  return datos;
}


async function extraerCalendario(clasificacion) {
  const $ = await cargarHTML('calendario-talavera.html');

  const jornadas = [];

  // Normalizar nombres para relacionar los equipos
  const normalizar = nombre =>
    limpiarTexto(nombre)
      .normalize('NFC')
      .toUpperCase();

  const equiposPorNombre = new Map(
    clasificacion.equipos.map(e => [
      normalizar(e.nombre),
      e.id
    ])
  );

  $('table.table-striped.table-hover').each((_, tabla) => {
    const cabecera = limpiarTexto(
      $(tabla).find('tr').first().text()
    );

    const coincidencia = cabecera.match(
      /Jornada\s+(\d+)\s*\((\d{2})-(\d{2})-(\d{4})\)/i
    );

    if (!coincidencia) return;

    const jornada = Number(coincidencia[1]);
    const dia = coincidencia[2];
    const mes = coincidencia[3];
    const anio = coincidencia[4];

    const fechaPrevista = `${anio}-${mes}-${dia}`;

    const partidos = [];

    $(tabla).find('tr').each((_, fila) => {
      const celdas = $(fila).children('td');

      if (celdas.length !== 3) return;

      const nombreLocal = limpiarTexto(celdas.eq(0).text());
      const nombreVisitante = limpiarTexto(celdas.eq(2).text());

      const idLocal = equiposPorNombre.get(
        normalizar(nombreLocal)
      );

      const idVisitante = equiposPorNombre.get(
        normalizar(nombreVisitante)
      );

      if (!idLocal || !idVisitante) {
        throw new Error(
          `Equipo desconocido: ${nombreLocal} - ${nombreVisitante}`
        );
      }

      partidos.push({
        jornada,
        fechaPrevista,

        local: {
          id: idLocal,
          nombre: nombreLocal,
        },

        visitante: {
          id: idVisitante,
          nombre: nombreVisitante,
        },

        esTalavera:
          idLocal === CONFIG.equipo ||
          idVisitante === CONFIG.equipo,
      });
    });

    if (partidos.length !== 7) {
      throw new Error(
        `Jornada ${jornada}: número incorrecto de partidos`
      );
    }

    jornadas.push({
      jornada,
      fechaPrevista,
      partidos,
    });
  });

  // Validar el calendario completo
  if (jornadas.length !== 26) {
    throw new Error(
      `Se esperaban 26 jornadas y se encontraron ${jornadas.length}`
    );
  }

  jornadas.sort((a, b) => a.jornada - b.jornada);

  if (jornadas.some((j, i) => j.jornada !== i + 1)) {
    throw new Error('Numeración de jornadas incorrecta');
  }

  const partidos = jornadas.flatMap(j => j.partidos);

  const partidosTalavera = partidos.filter(p => p.esTalavera);

  if (partidosTalavera.length !== 26) {
    throw new Error('Calendario del Talavera incompleto');
  }

  console.log('\n=== CALENDARIO DEL TALAVERA ===\n');

  console.table(
    partidosTalavera.map(p => ({
      Jornada: p.jornada,
      Fecha: p.fechaPrevista,
      Rival: p.local.id === CONFIG.equipo
        ? p.visitante.nombre
        : p.local.nombre,
      Condicion: p.local.id === CONFIG.equipo
        ? 'Local'
        : 'Visitante',
    }))
  );

  const datos = {
    temporada: '2026/2027',
    fuente: 'FEXFUTBOL',
    totalJornadas: jornadas.length,
    totalPartidos: partidos.length,
    jornadas,
  };

  await guardarJSON('calendario.json', datos);

  return datos;
}


async function extraerEquipos(clasificacion) {
  const $ = await cargarHTML('proxima-jornada.html');

  const escudos = new Map();

  // Recorrer los equipos locales y visitantes
  $('.font_widgetL h4 a, .font_widgetV h4 a')
    .each((_, enlace) => {

      const href = $(enlace).attr('href');

      if (!href) return;

      const url = new URL(href, CONFIG.baseUrl);

      const id = Number(
        url.searchParams.get('Codigo_Equipo')
      );

      if (!id) return;

      const contenedor = $(enlace).closest('td');

      const imagen = contenedor
        .find('.escudo_widgetL img, .escudo_widgetV img')
        .first()
        .attr('src');

      if (!imagen) return;

      escudos.set(
        id,
        new URL(imagen, CONFIG.baseUrl).href
      );
    });

  const equipos = clasificacion.equipos.map(e => ({
    id: e.id,
    nombre: e.nombre,
    esTalavera: e.esTalavera,

    escudoOrigen: escudos.get(e.id) ?? null,

    escudo: e.esTalavera
      ? '/images/EscudoUD-Talavera.png'
      : `/images/equipos/${e.id}.webp`,
  }));

  const sinEscudo = equipos.filter(e => !e.escudoOrigen);

  if (sinEscudo.length > 0) {
    throw new Error(
      'Equipos sin escudo: ' +
      sinEscudo.map(e => e.nombre).join(', ')
    );
  }

  console.log('\n=== EQUIPOS Y ESCUDOS ===\n');

  console.table(
    equipos.map(e => ({
      ID: e.id,
      Equipo: e.nombre,
      Escudo: e.escudoOrigen ? 'Encontrado' : 'Pendiente',
    }))
  );

  const datos = {
    temporada: '2026/2027',
    fuente: 'FEXFUTBOL',
    totalEquipos: equipos.length,
    equipos,
  };

  await guardarJSON('equipos.json', datos);

  return datos;
}

async function extraerProximaJornada(clasificacion, calendario) {
  const $ = await cargarHTML('proxima-jornada.html');

  const siguienteJornada = calendario.jornadas.find(
    j => j.jornada > clasificacion.jornada
  );

  if (!siguienteJornada) {
    throw new Error('No hay más jornadas en el calendario');
  }

  const jornada = siguienteJornada.jornada;
  const partidos = [];

  $('.font_widgetL h4 a').each((_, enlaceLocal) => {

    const tabla = $(enlaceLocal).closest('table');

    const enlaceVisitante = tabla
      .find('.font_widgetV h4 a')
      .first();

    if (!enlaceVisitante.length) return;

    const urlLocal = new URL(
      $(enlaceLocal).attr('href'),
      CONFIG.baseUrl
    );

    const urlVisitante = new URL(
      enlaceVisitante.attr('href'),
      CONFIG.baseUrl
    );

    const idLocal = Number(
      urlLocal.searchParams.get('Codigo_Equipo')
    );

    const idVisitante = Number(
      urlVisitante.searchParams.get('Codigo_Equipo')
    );

    // Comprobar que coincide con el calendario
    const partidoCalendario = siguienteJornada.partidos.find(
      p =>
        p.local.id === idLocal &&
        p.visitante.id === idVisitante
    );

    if (!partidoCalendario) {
      throw new Error(
        `Partido no encontrado en la jornada ${jornada}`
      );
    }

    // Fecha y hora
    const horario = limpiarTexto(
      tabla.find('.horario').first().text()
    );

    const fechaEncontrada = horario.match(
      /(\d{2})-(\d{2})-(\d{4})/
    );

    const horaEncontrada = horario.match(
      /\b([01]\d|2[0-3]):[0-5]\d\b/
    );

    const fecha = fechaEncontrada
      ? `${fechaEncontrada[3]}-${fechaEncontrada[2]}-${fechaEncontrada[1]}`
      : partidoCalendario.fechaPrevista;

    // Estadio
    const enlaceCampo = tabla
      .find('a[href*="Codigo_Campo="]')
      .first();

    const estadio = limpiarTexto(
      enlaceCampo.text()
    ) || null;

    const superficie = limpiarTexto(
      enlaceCampo.parent().find('span').text()
    ) || null;

    const partido = {
      jornada,
      fecha,
      hora: horaEncontrada ? horaEncontrada[0] : null,

      local: {
        id: idLocal,
        nombre: limpiarTexto($(enlaceLocal).text()),
      },

      visitante: {
        id: idVisitante,
        nombre: limpiarTexto(enlaceVisitante.text()),
      },

      estadio,
      superficie,

      esTalavera:
        idLocal === CONFIG.equipo ||
        idVisitante === CONFIG.equipo,
    };

    partidos.push(partido);
  });

  // Validaciones
  if (partidos.length !== 7) {
    throw new Error(
      `Se esperaban 7 partidos y se encontraron ${partidos.length}`
    );
  }

  const identificadores = partidos.map(
    p => `${p.local.id}-${p.visitante.id}`
  );

  if (new Set(identificadores).size !== partidos.length) {
    throw new Error('Se han encontrado partidos duplicados');
  }

  const partidoTalavera = partidos.find(p => p.esTalavera);

  if (!partidoTalavera) {
    throw new Error('No se encuentra el próximo partido del Talavera');
  }

  console.log('\n=== PRÓXIMA JORNADA ===\n');

  console.table(
    partidos.map(p => ({
      Local: p.local.nombre,
      Visitante: p.visitante.nombre,
      Fecha: p.fecha,
      Hora: p.hora ?? 'Pendiente',
      Estadio: p.estadio,
    }))
  );

  console.log('\n=== PRÓXIMO PARTIDO DEL TALAVERA ===\n');
  console.log(partidoTalavera);

  const datos = {
    temporada: '2026/2027',
    fuente: 'FEXFUTBOL',
    jornada,
    partidos,
    partidoTalavera,
  };

  await guardarJSON('proxima-jornada.json', datos);

  return datos;
}

async function main() {
  console.log('Extractor FEXFUTBOL - UD Talavera');
  console.log('================================');

  const clasificacion = await extraerClasificacion();

  const resultados = await extraerResultados(
    clasificacion.jornada
  );

  const calendario = await extraerCalendario(
    clasificacion
  );

  const equipos = await extraerEquipos(
    clasificacion
  );

  const proximaJornada = await extraerProximaJornada(
    clasificacion,
    calendario
  );

  console.log('\n=== RESUMEN DE EXTRACCIÓN ===\n');

  console.log(`Jornada actual: ${clasificacion.jornada}`);
  console.log(`Equipos procesados: ${clasificacion.equipos.length}`);
  console.log(`Resultados procesados: ${resultados.partidos.length}`);
  console.log(`Jornadas del calendario: ${calendario.totalJornadas}`);
  console.log(`Partidos del calendario: ${calendario.totalPartidos}`);
  console.log(`Escudos encontrados: ${equipos.totalEquipos}`);
  console.log(`Próxima jornada: ${proximaJornada.jornada}`);
  console.log(`Próximos partidos: ${proximaJornada.partidos.length}`);

  console.log('\nExtracción completada correctamente.');
}

main().catch(error => {
  console.error('Error:', error.message);
  process.exitCode = 1;
});
