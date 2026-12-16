import {
  Client,
  GatewayIntentBits,
  ChannelType,
  ForumChannel,
  Events,
} from 'discord.js';
import { GoogleGenAI, Type } from '@google/genai';
import cron from 'node-cron';

// 1. Inicializar clientes
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // Necesario para leer comandos de texto como !testprompt
  ],
});

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// 2. Función para obtener los títulos de hilos anteriores (Memoria)
async function obtenerPromptsAnteriores(foro_esp: ForumChannel, foro_eng: ForumChannel): Promise<string[]> {
    const hilosActivos = await foro_esp.threads.fetchActive();
    const hilosArchivados = await foro_esp.threads.fetchArchived({ limit: 30 });

    const titulosActivos = hilosActivos.threads.map((hilo) => hilo.name);
    const titulosArchivados = hilosArchivados.threads.map((hilo) => hilo.name);


    const activeThreads = await foro_eng.threads.fetchActive();
    const archivedThreads = await foro_eng.threads.fetchArchived({ limit: 30 });

    const activeTitles = activeThreads.threads.map((thread) => thread.name);
    const archivedTitles = archivedThreads.threads.map((thread) => thread.name);

    return [...new Set([...titulosActivos, ...titulosArchivados, ...activeTitles, ...archivedTitles])];
}

// 3. Función para generar un prompt nuevo con estructura fija
async function generarNuevoPrompt(historial: string[]) {

    const hoy : Date = new Date();

    const fechaEsp = hoy.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
    const fechaEng = hoy.toLocaleDateString('en-US', { day: '2-digit', month: '2-digit' });

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: `Eres el organizador de retos creativos semanales de un servidor de Discord.
    
    Estos son los títulos de los prompts que YA se publicaron anteriormente, tanto en español como en ingles (NO los repitas ni hagas variaciones obvias de ellos):
    ${historial.length > 0 ? historial.map((prompt) => `- ${prompt}`).join('\n') : 'Ninguno aún.'}
    
    Crea un prompt semanal completamente nuevo, interesante y original, en español y su traduccion al ingles.
    En el caso de que el dia de hoy sea una fecha festiva, crea un prompt relacionado, puede no ser igual en español e ingles (ej. diferencia en estaciones del año,
    o dias festivos que usualmente no se celebran en paises hispanoablantes como el thanksgiving), dia actual: ${hoy}`,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titulo: {
            type: Type.STRING,
            description: 'Título corto y llamativo para el hilo del foro (ej: Ciudad Submarina)',
          },
          descripcion: {
            type: Type.STRING,
            description: `Para la descripcion, comienza con la fecha del dia (${fechaEsp}) y 3 emojis relacionados al prompt (ej: (24/08) [nueva linea] :emoji: :emoji: :emoji:), y luego, 
                        pon exactamente esto: Al final de la semana se elegiran aleatoriamente los dibujos que seran publicados en nuestras redes!
                        (Para ser acreditados manda link de tus redes en la seccion de portafolios o manda link de tu dibujo subido
                        a alguna red social`,
          },

          title: {
            type: Type.STRING,
            description: 'Mismo prompt, pero en ingles',
          },
          description: {
            type: Type.STRING,
            description: `Para la descripcion en ingles, comienza con la fecha del dia pero en orden ingles (${fechaEng}) y mismos 3 emojis (ej: (08/24) [nueva linea] :emoji: :emoji: :emoji:), y luego agrega
                        exactamente esto al final: At the end of the week, several drawings will be randomly selected and uploaded to our social media!
                        To be credited, send us a link to your drawing or post your social media links in the portfolio section.`
          }
        },
        required: ['titulo', 'descripcion', 'title', 'description'],
      },
    },
  });

  if (!response.text) throw new Error('La IA no devolvió respuesta.');
  return JSON.parse(response.text) as {
    titulo: string;
    descripcion: string;
    title: string;
    description: string;
  };
}

// 4. Función principal que publica en el Foro de Discord
async function publicarPromptSemanal() {
  try {
    const espChannelId = process.env.ESP_FORUM_CHANNEL_ID!;
    const canal_esp = await client.channels.fetch(espChannelId);

    if (!canal_esp || canal_esp.type !== ChannelType.GuildForum) {
      console.error('El ID proporcionado no corresponde a un canal de Foro. (Español)');
      return;
    }


    const engChannelId = process.env.ENG_FORUM_CHANNEL_ID!;
    const canal_eng = await client.channels.fetch(engChannelId);

    if (!canal_eng || canal_eng.type !== ChannelType.GuildForum) {
      console.error('El ID proporcionado no corresponde a un canal de Foro. (Ingles)');
      return;
    }


    const historial = await obtenerPromptsAnteriores(canal_esp, canal_eng);
    const nuevoPrompt = await generarNuevoPrompt(historial);

    // Crear la publicación en el foro
    const hiloCreado = await canal_esp.threads.create({
      name: nuevoPrompt.titulo,
      message: {
        content: nuevoPrompt.descripcion,
      },
    });

    console.log(`✅ Publicación creada con éxito: ${hiloCreado.name}`);

    const createdThread = await canal_eng.threads.create({
      name: nuevoPrompt.title,
      message: {
        content: nuevoPrompt.description,
      },
    });

    console.log(`✅ Publicación creada con éxito: ${createdThread.name}`);
  } catch (error) {
    console.error('❌ Error al publicar el prompt semanal:', error);
  }
}

// 5. Eventos del Bot
client.once(Events.ClientReady, (c) => {
  console.log(`🤖 Bot conectado como ${c.user.tag}`);

  // Programar ejecución: Todos los lunes a las 10:00 AM
  cron.schedule('0 10 * * 1', () => {
    console.log('⏰ Ejecutando tarea semanal programada...');
    publicarPromptSemanal();
  });
});

// Comando manual de prueba para testear ahora mismo
client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;

  if (message.content === '!testprompt') {
    await message.reply('Generando prompt de prueba en el foro...');
    await publicarPromptSemanal();
  }
});

// Iniciar sesión
client.on(Events.Debug, (info) => {
  console.log('[DISCORD DEBUG]:', info);
});

client.on(Events.Error, (error) => {
  console.error('❌ Error en el cliente de Discord:', error);
});

console.log('Token cargado:', process.env.DISCORD_TOKEN ? 'SÍ (longitud: ' + process.env.DISCORD_TOKEN.length + ')' : 'NO (undefined)');

client.login(process.env.DISCORD_TOKEN)
  .then(() => console.log('🔑 Login resuelto'))
  .catch((err) => console.error('🚨 Error en login:', err));
const port = Number(process.env.PORT) || 8080;

Bun.serve({
  port,
  hostname: '0.0.0.0',
  fetch(req) {
    return new Response('Bot activo 24/7', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  },
});

console.log(`🌐 Servidor web escuchando en el puerto ${port}`);