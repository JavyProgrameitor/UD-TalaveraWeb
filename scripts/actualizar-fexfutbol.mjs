
import fs from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';
import { fileURLToPath } from 'node:url';
import {
  crearSesion,
  cerrarSesion,
  descargarHTML,
  urlClasificacion,
  urlCalendario,
  urlJornada
} from './descargar-fexfutbol.mjs';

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

  await fs.mkdir(DATA_DIR, {
    recursive: true,
  });

  const archivo = path.join(
    DATA_DIR,
    nombreArchivo
  );

  const temporal = `${archivo}.${process.pid}.tmp`;

  const contenido =
    JSON.stringify(datos, null, 2) + '\n';

  try {

    // Comprobar si realmente existen cambios

    const anterior = await fs.readFile(
      archivo,
      'utf8'
    ).catch(error => {

      if (error.code === 'ENOENT') {
        return null;
      }

      throw error;

    });

    if (anterior === contenido) {

      console.log(`Sin cambios: ${nombreArchivo}`);

      return false;

    }

    // Escribir primero en un archivo temporal

    await fs.writeFile(
      temporal,
      contenido,
      'utf8'
    );

    // Sustituir el archivo original

    await fs.rename(
      temporal,
      archivo
    );

    console.log(`Archivo actualizado: ${nombreArchivo}`);

    return true;

  } finally {

    // Eliminar archivos temporales residuales

    await fs.rm(temporal, {
      force: true,
    });

  }

}
// Extraer clasificación
async function extraerClasificacion(html = null) {
  const $ = html ?? await cargarHTML('clasificacion-actual.html');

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


  return clasificacion;
}


async function extraerResultados(jornada, html = null) {

  const $ = html ?? await cargarHTML(
    'clasificacion-actual.html'
  );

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

  return datos;
}


async function extraerHistoricoResultados(
  clasificacion,
  calendario,
  sesion,
  htmlClasificacion
) {

  console.log('\n=== HISTÓRICO DE RESULTADOS ===\n');

  const modoCompleto = process.argv.includes('--completo');

  const jornadas = [];

  const jornadaActual = clasificacion.jornada;

  let historicoAnterior = null;

  let jornadasReutilizadas = 0;
  let jornadasDescargadas = 0;
  let jornadasDesdeClasificacion = 0;

  // 1. Recuperar el histórico almacenado

  try {

    const contenido = await fs.readFile(
      path.join(DATA_DIR, 'historico-resultados.json'),
      'utf8'
    );

    const datos = JSON.parse(contenido);

    if (
      datos.temporada === clasificacion.temporada &&
      Array.isArray(datos.jornadas)
    ) {
      historicoAnterior = datos;
    }

  } catch (error) {

    if (error.code !== 'ENOENT') {
      throw error;
    }

    console.log('No existe histórico anterior.');

  }

  if (modoCompleto) {
    console.log('Modo: revisión completa');
  } else {
    console.log('Modo: actualización incremental');
  }

  // 2. Validar los partidos de una jornada

  function validarPartidos(partidos, jornadaCalendario) {

    if (
      !Array.isArray(partidos) ||
      partidos.length !== jornadaCalendario.partidos.length
    ) {
      return false;
    }

    const identificadores = new Set();

    for (const partido of partidos) {

      if (
        !partido?.local ||
        !partido?.visitante ||
        partido.jornada !== jornadaCalendario.jornada
      ) {
        return false;
      }

      const identificador =
        `${partido.local.id}-${partido.visitante.id}`;

      if (identificadores.has(identificador)) {
        return false;
      }

      identificadores.add(identificador);

      const coincide = jornadaCalendario.partidos.some(
        p =>
          p.local.id === partido.local.id &&
          p.visitante.id === partido.visitante.id
      );

      if (!coincide) {
        return false;
      }

      if (typeof partido.tieneResultado !== 'boolean') {
        return false;
      }

      if (partido.tieneResultado) {

        if (
          !Number.isInteger(partido.local.goles) ||
          !Number.isInteger(partido.visitante.goles) ||
          partido.local.goles < 0 ||
          partido.visitante.goles < 0
        ) {
          return false;
        }

      } else {

        if (
          partido.local.goles !== null ||
          partido.visitante.goles !== null
        ) {
          return false;
        }

      }

    }

    return true;

  }

  // 3. Procesar todas las jornadas

  for (
    let jornada = 1;
    jornada <= jornadaActual;
    jornada++
  ) {

    const jornadaCalendario = calendario.jornadas.find(
      j => j.jornada === jornada
    );

    if (!jornadaCalendario) {
      throw new Error(
        `Jornada ${jornada} no encontrada en calendario`
      );
    }

    const jornadaGuardada = historicoAnterior?.jornadas.find(
      j => j.jornada === jornada
    );

    const historicoValido =
      jornadaGuardada &&
      validarPartidos(
        jornadaGuardada.partidos,
        jornadaCalendario
      );

    const tienePendientes =
      historicoValido &&
      jornadaGuardada.partidos.some(
        p => !p.tieneResultado
      );

    const esReciente = jornada >= jornadaActual - 2;

    const necesitaActualizar =
      modoCompleto ||
      !historicoValido ||
      tienePendientes ||
      esReciente;

    // 4. Reutilizar jornadas antiguas completas

    if (!necesitaActualizar) {

      console.log(
        `Jornada ${jornada}: reutilizada del histórico`
      );

      jornadas.push({
        jornada,
        fechaPrevista: jornadaCalendario.fechaPrevista,
        partidos: jornadaGuardada.partidos,
      });

      jornadasReutilizadas++;

      continue;

    }

    // 5. Obtener el HTML necesario

    let $;

    if (jornada === jornadaActual) {

      console.log(
        `Jornada ${jornada}: reutilizando clasificación actual`
      );

      $ = htmlClasificacion;

      jornadasDesdeClasificacion++;

    } else {

      console.log(
        `Jornada ${jornada}: descargando actualización`
      );

      $ = await descargarHTML(
        urlClasificacion(jornada),
        sesion,
        '#CL_Detalle table'
      );

      jornadasDescargadas++;

    }

    // 6. Verificar la jornada recibida

    const enlace = $(
      '#CL_Detalle a[href*="NFG_VisCalendario_Vis"]'
    ).first().attr('href');

    if (!enlace) {
      throw new Error(
        `No se puede identificar la jornada ${jornada}`
      );
    }

    const jornadaRecibida = Number(
      new URL(enlace, CONFIG.baseUrl)
        .searchParams.get('CodJornada')
    );

    if (jornadaRecibida !== jornada) {
      throw new Error(
        `Jornada solicitada: ${jornada}. ` +
        `Recibida: ${jornadaRecibida}`
      );
    }

    // 7. Extraer y validar los resultados

    const resultados = await extraerResultados(
      jornada,
      $
    );

    if (
      !validarPartidos(
        resultados.partidos,
        jornadaCalendario
      )
    ) {
      throw new Error(
        `Resultados no válidos en jornada ${jornada}`
      );
    }

    // Evitar perder marcadores previamente publicados

    if (historicoValido) {

      for (const anterior of jornadaGuardada.partidos) {

        const actual = resultados.partidos.find(
          p =>
            p.local.id === anterior.local.id &&
            p.visitante.id === anterior.visitante.id
        );

        if (
          anterior.tieneResultado &&
          !actual?.tieneResultado
        ) {
          throw new Error(
            `Ha desaparecido un resultado de la jornada ${jornada}. ` +
            'Se requiere revisión manual.'
          );
        }

      }

    }

    jornadas.push({
      jornada,
      fechaPrevista: jornadaCalendario.fechaPrevista,
      partidos: resultados.partidos,
    });

  }

  // 8. Construir el histórico definitivo

  const partidos = jornadas.flatMap(
    j => j.partidos
  );

  const datos = {

    temporada: clasificacion.temporada,
    fuente: 'FEXFUTBOL',

    ultimaJornada: jornadaActual,

    totalJornadas: jornadas.length,
    totalPartidos: partidos.length,

    partidosDisputados: partidos.filter(
      p => p.tieneResultado
    ).length,

    partidosPendientes: partidos.filter(
      p => !p.tieneResultado
    ).length,

    jornadas,

  };

  console.log('\n=== RESUMEN DEL HISTÓRICO ===\n');

  console.log(`Jornadas: ${datos.totalJornadas}`);
  console.log(`Partidos: ${datos.totalPartidos}`);
  console.log(`Disputados: ${datos.partidosDisputados}`);
  console.log(`Pendientes: ${datos.partidosPendientes}`);

  console.log('\n=== OPTIMIZACIÓN DE CONSULTAS ===\n');

  console.log(
    `Jornadas reutilizadas: ${jornadasReutilizadas}`
  );

  console.log(
    `Jornadas descargadas: ${jornadasDescargadas}`
  );

  console.log(
    `Jornadas desde clasificación: ${jornadasDesdeClasificacion}`
  );

  return datos;

}


async function extraerCalendario(clasificacion, html = null) {
  const $ = html ?? await cargarHTML('calendario-talavera.html');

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

  return datos;
}

async function extraerEquipos(clasificacion, html = null) {
  const $ = html ?? await cargarHTML('proxima-jornada.html');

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
      ? '/images/EscudoUD-Talavera.webp'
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

  return datos;
}

async function extraerProximaJornada(
  clasificacion,
  calendario,
  html = null
) {
  const $ = html ?? await cargarHTML('proxima-jornada.html');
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


  return datos;
}
function determinarEstadoLiga(
  jornadaActual,
  calendario,
  historico
) {

  if (jornadaActual < calendario.totalJornadas) {
    return 'en-curso';
  }

  if (
    historico.partidosPendientes === 0 &&
    historico.partidosDisputados === calendario.totalPartidos
  ) {
    return 'finalizada';
  }

  return 'pendiente-de-cierre';

}

function probarEstadosLiga() {

  const calendario = {
    totalJornadas: 26,
    totalPartidos: 182,
  };

  const casos = [
    {
      jornada: 10,
      disputados: 70,
      pendientes: 0,
      esperado: 'en-curso',
    },
    {
      jornada: 26,
      disputados: 180,
      pendientes: 2,
      esperado: 'pendiente-de-cierre',
    },
    {
      jornada: 26,
      disputados: 182,
      pendientes: 0,
      esperado: 'finalizada',
    },
    {
      jornada: 26,
      disputados: 181,
      pendientes: 0,
      esperado: 'pendiente-de-cierre',
    },
  ];

  const resultados = casos.map(caso => {

    const estado = determinarEstadoLiga(
      caso.jornada,
      calendario,
      {
        partidosDisputados: caso.disputados,
        partidosPendientes: caso.pendientes,
      }
    );

    return {
      Jornada: caso.jornada,
      Disputados: caso.disputados,
      Pendientes: caso.pendientes,
      Esperado: caso.esperado,
      Obtenido: estado,
      Correcto: estado === caso.esperado,
    };

  });

  console.table(resultados);

  if (resultados.some(r => !r.Correcto)) {
    throw new Error('Error en las pruebas de estado de liga');
  }

  console.log('Todas las pruebas superadas.');

}

async function main() {

  console.log('Extractor FEXFUTBOL - UD Talavera');
  console.log('================================');

  const sesion = await crearSesion();

  try {

    // 1. Descargar y extraer clasificación

    const htmlClasificacion = await descargarHTML(
      urlClasificacion(),
      sesion,
      '#CL_Detalle table'
    );

    const clasificacion = await extraerClasificacion(
      htmlClasificacion
    );

    const jornadaActual = clasificacion.jornada;

    if (
      !Number.isInteger(jornadaActual) ||
      jornadaActual < 1 ||
      jornadaActual > 26
    ) {
      throw new Error('Jornada actual no válida');
    }

    console.log(`\nJornada actual: ${jornadaActual}`);

    // 2. Descargar y extraer calendario

    const htmlCalendario = await descargarHTML(
      urlCalendario(jornadaActual),
      sesion,
      'table.table-striped.table-hover'
    );

    const calendario = await extraerCalendario(
      clasificacion,
      htmlCalendario
    );


    // 3. Recuperar histórico

    const historico = await extraerHistoricoResultados(
      clasificacion,
      calendario,
      sesion,
      htmlClasificacion
    );

    // 4. Determinar el estado de la liga regular

    const existeProximaJornada =
      jornadaActual < calendario.totalJornadas;

    const estadoLiga = determinarEstadoLiga(
      jornadaActual,
      calendario,
      historico
    );

    console.log(`\nEstado de la liga regular: ${estadoLiga}`);

    clasificacion.estadoLiga = estadoLiga;

    // 5. Preparar equipos y próxima jornada

    let equipos;
    let proximaJornada;

    if (existeProximaJornada) {

      // Liga regular en curso

      const htmlProximaJornada = await descargarHTML(
        urlJornada(jornadaActual + 1),
        sesion,
        '.font_widgetL h4 a'
      );

      equipos = await extraerEquipos(
        clasificacion,
        htmlProximaJornada
      );

      proximaJornada = await extraerProximaJornada(
        clasificacion,
        calendario,
        htmlProximaJornada
      );

      proximaJornada.estadoLiga = estadoLiga;

    } else {

      // Última jornada de la liga regular

      console.log(
        'No existen más jornadas en el calendario regular.'
      );

      // Conservar el catálogo de equipos y escudos

      equipos = JSON.parse(
        await fs.readFile(
          path.join(DATA_DIR, 'equipos.json'),
          'utf8'
        )
      );

      if (
        equipos.temporada !== clasificacion.temporada ||
        !Array.isArray(equipos.equipos) ||
        equipos.equipos.length !== clasificacion.equipos.length ||
        !clasificacion.equipos.every(e =>
          equipos.equipos.some(c => c.id === e.id)
        )
      ) {
        throw new Error(
          'El catálogo de equipos no corresponde a la liga actual'
        );
      }

      proximaJornada = {

        temporada: clasificacion.temporada,
        fuente: 'FEXFUTBOL',
        estadoLiga,
        jornada: null,
        partidos: [],
        partidoTalavera: null,

      };

    }

    // 8. Obtener resultados de la última jornada

    const ultimaJornada = historico.jornadas.find(
      j => j.jornada === jornadaActual
    );

    if (!ultimaJornada) {
      throw new Error(
        'No se encuentran los resultados de la última jornada'
      );
    }

    const resultados = {
      temporada: clasificacion.temporada,
      jornada: ultimaJornada.jornada,
      fuente: 'FEXFUTBOL',
      partidos: ultimaJornada.partidos,
    };

    // 9. Guardar después de validar la extracción

    console.log('\n=== GUARDANDO ARCHIVOS JSON ===\n');

    await guardarJSON(
      'clasificacion.json',
      clasificacion
    );

    await guardarJSON(
      'calendario.json',
      calendario
    );

    await guardarJSON(
      'equipos.json',
      equipos
    );

    await guardarJSON(
      'proxima-jornada.json',
      proximaJornada
    );

    await guardarJSON(
      'resultados.json',
      resultados
    );

    await guardarJSON(
      'historico-resultados.json',
      historico
    );

    // 10. Resumen final

    console.log('\n=== RESUMEN DE EXTRACCIÓN ===\n');

    console.log(`Jornada actual: ${jornadaActual}`);
    console.log(`Equipos: ${equipos.totalEquipos}`);
    console.log(`Jornadas calendario: ${calendario.totalJornadas}`);
    console.log(`Partidos calendario: ${calendario.totalPartidos}`);
    console.log(`Próxima jornada: ${proximaJornada.jornada}`);
    console.log(`Jornadas históricas: ${historico.totalJornadas}`);
    console.log(`Partidos históricos: ${historico.totalPartidos}`);
    console.log(`Partidos disputados: ${historico.partidosDisputados}`);
    console.log(`Partidos pendientes: ${historico.partidosPendientes}`);

    console.log('\nExtracción automática completada correctamente.');

  } finally {

    await cerrarSesion(sesion);

  }

}

if (process.argv.includes('--test-estados')) {

  try {
    probarEstadosLiga();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }

} else {

  main().catch(error => {
    console.error('Error:', error.message);
    process.exitCode = 1;
  });

}
