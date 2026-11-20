# RouteCore Freight — Documentación Técnica y Funcional

**RouteCore Freight** es una plataforma web docente y operativa para la **simulación de rutas multimodales puerta a puerta** y la **exploración interactiva de infraestructuras logísticas globales** (puertos marítimos, terminales ferroviarias intermodales, aeropuertos y terminales logísticas/ZAL).

---

## 1. Arquitectura y Stack Tecnológico

| Capa | Tecnología | Propósito |
| :--- | :--- | :--- |
| **Frontend** | React 19 + TypeScript + Vite | SPA modular con comparador multimodal, buscador paginado y vistas de mapa. |
| **Estilos e Iconos** | Tailwind CSS v4 + Lucide React | Interfaz limpia orientada a mapas e información operativa legible. |
| **Mapas** | Google Maps Platform (`@vis.gl/react-google-maps`) | Mapa base, marcadores avanzados (`AdvancedMarker`), polilíneas geodésicas/reales y fichas (`InfoWindow`). |
| **Backend** | Node.js + Express + TypeScript (`server.ts`) | Proxy seguro para APIs, motores de cálculo de grafos (marítimo, ferroviario, aéreo) y endpoints REST. |
| **Motor Marítimo** | `searoute-ts` (red MARNET) | Cálculo Dijkstra sobre vías marítimas navegables reales, canales y estrechos sin atravesar tierra. |
| **Motor Ferroviario** | Grafo de vías Natural Earth (`ne_10m_railroads`) | Enrutamiento Dijkstra/A\* por traza física real de ferrocarril. |
| **Motor Aéreo** | `Jonty/airline-route-data` + fallback OpenFlights | Grafo actualizado semanalmente de rutas aéreas comerciales reales y aerolíneas operadoras. |
| **IA / Noticias en vivo** | Google Gemini (`@google/genai` + Google Search Grounding) | Verificación bajo demanda de sanciones, cierres de espacio aéreo, huelgas o bloqueos en corredores. |

---

## 2. Módulos y Funcionalidades Principales

La aplicación se divide en tres áreas principales accesibles desde la cabecera superior (**Simulador**, **Estructuras Logísticas** y **Rutas Principales**), además de la exportación de simulaciones a JSON.

### A. Simulador de Rutas Multimodales (`Simulador`)

Permite planificar cualquier envío internacional o nacional comparando alternativas reales puerta a puerta:

1. **Parámetros de entrada (`RouteFormScreen.tsx`)**:
   - **Origen y Destino**: Autocompletado conectado a Google Places (puertos, ciudades, polígonos, estaciones o direcciones exactas).
   - **Naturaleza de la carga**:
     - `general`: Carga seca / paletizada.
     - `refrigerated`: Mercancía refrigerada / Reefer (aplica sobrecoste térmico y mayor factor de emisiones).
     - `hazmat`: Mercancías peligrosas ADR / IMDG.
     - `heavy_bulk`: Maquinaria o granel pesado.
     - `high_value`: Alto valor / electrónica urgente.
   - **Tipo de consolidación (`loadType`)**:
     - `auto`: Selección automática según peso y volumen.
     - `FCL` (Contenedor completo) vs. `LCL` (Grupaje marítimo/ferroviario, añadiendo tiempos de consolidación CFS y transbordo).
     - `FTL` (Camión completo) vs. `LTL` (Grupaje terrestre en palés con paso por cross-dock).
     - `AIR_EXPRESS` (Prioritario ULD en aeropuerto).
   - **Peso (kg) y Volumen (m³)**: Cálculo automático de peso tasable (*chargeable weight*), factor de estiba y estimación de TEU equivalentes del envío.
   - **Preferencias viales**: Evitar peajes, evitar autopistas, permitir ferris y perfil camión.

2. **Motores de cálculo por modo (`src/providers/*` + `server.ts`)**:
   - **Carretera (`roadProvider.ts`)**: Consulta rutas viales reales mediante Google Routes API v2 (`/api/maps/routes-compute`), calcula peajes/costes operativos y **geolocaliza sobre la propia autopista las paradas estimadas de descanso obligatorio del conductor** según el **Reglamento (CE) 561/2006** (pausas de 45 min tras 4,5 h, descansos diarios de 11 h cada 9 h de conducción y descansos semanales de 45 h), vinculando además plataformas logísticas/ZAL y centros *cross-dock* regionales (p. ej. *La Jonquera*, *PLAZA Zaragoza*, *Lyon Chesnes*, *GVZ Fráncfort*, *CLIP Poznań*) sin gastar llamadas extra a la API de Google Maps.
   - **Ferrocarril (`railProvider.ts` + `/api/providers/rail-optimize`)**: Enruta estrictamente a través de las **terminales ferroviarias intermodales del catálogo de Estructuras Logísticas** (p. ej., desde Albacete realiza acarreo en camión hasta *Valencia Fuente de San Luis* o *Madrid-Abroñigal*), descompone el trayecto ferroviario en **escalas intermodales reales** (Lyon, Mannheim, Duisburg, Berlín, Varsovia, Minsk, Moscú Vorsino…) e inserta obligatoriamente las **terminales fronterizas de cambio de ancho de vía** (`1668 ↔ 1435 mm` en *Portbou / Irún* y `1435 ↔ 1520 mm` en *Małaszewicze* o *Dostyk*).
   - **Marítimo (`seaProvider.ts` + `/api/providers/sea-optimize` + `maritimeNetwork.ts`)**: Aplica una **topología jerárquica realista de líneas regulares (*Hub & Spoke*, cabotaje insular y separación industrial *tramp*)** inspirada en las estadísticas puerto-a-puerto de Eurostat (`mar_go`), UNCTAD, Puertos del Estado y APDL/APS:
     - Excluye puertos puramente industriales/graneleros sin línea regular de contenedores (como *Avilés `ESAVI`*, *Ferrol*, *Pasaia*, *A Coruña* o *Aveiro*), realizando el acarreo terrestre hacia terminales reales de contenedores (*Gijón-El Musel*, *Bilbao*, *Vigo*, *Leixões*…).
     - Respeta las **puertas reales de cabotaje insular** (p. ej. *Azores* conecta regularmente desde *Lisboa* y *Leixões/Oporto*; *Madeira* desde *Lisboa, Leixões y Las Palmas*; *Baleares* desde *Barcelona, Valencia y Alicante*).
     - En puertos *feeder* regionales (*Gijón, Bilbao, Vigo, Santander, Dublín, Gotemburgo…*), encadena automáticamente **escalas reales de transbordo `Hub & Spoke`** (`Feeder → Hub de Transbordo [Algeciras, Rotterdam, Valencia, Lisboa…] → Buque Madre / Cabotaje`) sobre la red navegable MARNET, sumando tiempos reales de escala portuaria.
   - **Aéreo (`airProvider.ts` + `/api/providers/air-route`)**: Busca vuelos directos o con escala mínima sobre aeropuertos de carga/comerciales reales, aplicando filtros de espacio aéreo restringido.
   - **Multimodal (`multimodalProvider.ts`)**: Genera combinaciones optimizadas entre modos (p. ej. camión + ferrocarril multi-hub o marítimo *Hub & Spoke* + tren portuario) priorizando tiempo o sostenibilidad CO₂.

3. **Comparador, Itinerario y Mapa Interactivo (`RouteComparator.tsx` + `FreightMap.tsx`)**:
   - Comparativa de distancia (km), tiempo total (tránsito + manipulaciones/descansos), emisiones CO₂ (kg y g/t·km), transbordos intermodales y paradas reglamentarias HGV.
   - **Desplegable compacto (*dropdown*) de transbordos y paradas**: En las tarjetas laterales del simulador, los transbordos (`T1, T2…`) y descansos HGV (`P1, P2…`) se agrupan en un selector desplegable compacto (*"Ver X transbordos"* / *"Ver X paradas HGV"*) para evitar listados excesivamente largos cuando existen múltiples escalas, manteniendo acceso directo con un clic a cada pin del mapa.
   - **Filtrado estricto sincronizado Mapa ↔ Sidebar**: Al seleccionar un filtro de modo de transporte (*Carretera, Ferrocarril, Marítimo, Aéreo* o *Multimodal*) en la barra superior del mapa, el panel lateral oculta automáticamente las rutas de los demás modos y muestra un acceso directo (`Ver todos`) para restaurar la comparativa completa.
   - **Auto-scroll sincronizado Mapa → Sidebar**: Al pulsar cualquier polilínea de ruta directamente sobre el mapa interactivo, el panel lateral se abre/enfoca y hace *scroll* suave automático hasta centrar la tarjeta correspondiente.
   - **Selector de estilo y tipo de mapa (`MapConfigPopover.tsx`)**: Accesible en los tres mapas de la aplicación (*Simulador, Estructuras Logísticas* y *Rutas Principales*) con persistencia local sincronizada entre vistas: **Claro Logístico** (predeterminado, baja saturación para resaltar rutas de colores), **Minimalista Plata**, **Google Estándar**, **Relieve / Terreno**, **Satélite Híbrido** y **Nocturno Oscuro**.
   - **Pins diferenciados en el mapa**: Marcadores específicos para origen, destino, **transbordos intermodales y marítimos (`T1, T2…`)**, **cambios de ancho ferroviario**, **plataformas cross-dock LTL** y **áreas de descanso reglamentario de camión (`P1, P2…`)**, todos pulsables con ventana de detalle (`InfoWindow`).
   - **Exportar JSON**: Descarga completa de origen, destino, especificación de carga y todas las rutas calculadas.

---

### B. Estructuras Logísticas y Conexiones Globales (`Estructuras Logísticas`)

Pensado especialmente para visualizar cómo se interconectan los nodos reales de la cadena de suministro global:

#### 1. Mapa Interactivo (`StructuresMapView.tsx`)
- **Geolocalización inicial a escala país (`zoom = 6`)**: Al abrir la vista (o pulsar el botón **"Mi ubicación · Ver red nacional disponible"**), el mapa solicita la ubicación del usuario (`navigator.geolocation`), centra la vista a escala aproximada nacional (tamaño España, `zoom = 6`) y carga toda la red disponible de puertos, terminales ferroviarias, aeropuertos y ZAL de esa zona sin consumir cuota de Places. Si el usuario deniega permisos, aplica respaldo automático centrado en España.
- **Interfaz limpia por defecto**: Muestra una barra compacta de búsqueda arriba a la izquierda con el botón **Filtros** (con contador de filtros activos) y el selector de estilo de mapa (`MapConfigPopover`).
- **Panel de Filtros desplegable bajo demanda**:
  - **En modo exploración**: Permite filtrar por tipo de nodo (*Todas*, *Puertos*, *Terminales de tren*, *Aeropuertos*, *Terminales logísticas*), hacer saltos rápidos de región (*España*, *Europa*, *América*, *Asia-Pacífico*, *Global*) y filtrar por escala/capacidad y carga compatibles.
  - **En modo conexiones (cuando un hub está abierto)**: Permite filtrar las rutas pintadas en el mapa por **Nivel de comercio** (*Troncal / Muy Alto*, *Principal / Medio-Alto*, *Feeder / Regional*), **Capacidad (TEU o equivalente)**, **Tipo de carga** y alternar entre vista global equilibrada (160 líneas repartidas por todos los continentes) o la red completa (600+ rutas).
- **Respeto del zoom manual**: Una vez abiertas las conexiones de un nodo, el usuario puede hacer *zoom in* o desplazarse libremente por cualquier región (p. ej. Europa o China) sin que el mapa regrese automáticamente a la vista global.
- **Información rica por cada enlace conectado**:
  - En las etiquetas de destino, barra inferior, panel lateral y en la **ficha emergente (`InfoWindow`)** al pulsar cualquier destino o polilínea se muestra:
    - **Tiempo aproximado de tránsito** (p. ej. `~26 d 21 h` en marítimo, `~5 h` en tren o `~3 h` en avión, con márgenes operativos de escala/canal/descansos).
    - **Distancia del corredor** (`km`).
    - **Nivel de comercio del enlace** (*Troncal / Muy Alto*, *Principal / Medio-Alto* o *Feeder / Regional*).
    - **Capacidad unitaria en TEU o equivalente**:
      - Marítimo: `14.000–24.000 TEU/buque (ULCV)`, `5.000–14.000 TEU (Neo-Panamax)`, `800–4.500 TEU (Feeder)`.
      - Ferrocarril: `~70–90 TEU/tren (~1.100 t · ~1.800 palés)`.
      - Aéreo: `~80–110 t · 25–35 ULD (~4–5 TEU eq.)` o `~15–45 t · 6–14 ULD`.
      - Carretera / Acarreo: `1–2 TEU/tráiler (24 t · 33 europalés)`.
    - **Frecuencia semanal estimada** de referencia de corredor (p. ej. `~4–7 salidas/sem (ref.)`, `~5–7 trenes bloque/sem`, `~2–5+ vuelos/día`).
    - **Acceso directo `"Simular ruta completa"`**: Pre-rellena el simulador con ese origen y destino exactos.

#### 2. Buscador y Catálogo Paginado (`DirectoryView.tsx`)
- Indexa cerca de **3.000 infraestructuras reales** entre puertos mundiales, aeropuertos comerciales, terminales ferroviarias curadas y nodos ferroviarios principales, además de ZAL y Puertos Secos (Coslada, ZAL Barcelona, PLAZA Zaragoza, ZAL Valencia, Duisburg Logport, Distripark Maasvlakte, etc.).
- **Resiliencia ante límites de cuota de Google Places**: Todos los tipos (incluidas terminales de tren y plataformas logísticas) cuentan con directorio propio integrado y permanecen disponibles aunque Google Places alcance su límite diario.
- **Paginación progresiva**: Carga por páginas (`24` resultados por lote) con botón inferior *"Cargar más infraestructuras"*.
- **Filtros dinámicos sensibles al modo**: Al seleccionar *Puertos*, *Terminales de tren*, *Aeropuertos* o *Terminales logísticas*, los selectores de capacidad y carga se adaptan automáticamente al modo elegido y restablecen criterios incompatibles.
- **Menú `"Ver conexiones"` en cada tarjeta**: Desplegable con doble acción:
  - **Ver en mapa**: Abre el mapa interactivo centrado en el hub y traza sus conexiones.
  - **Ver listado completo**: Abre el modal con el 100% de destinos conectados sin recortes.

#### 3. Modal de Listado Completo (`ConnectionsListModal.tsx`)
- Lista todas las rutas salientes del hub seleccionado con búsqueda instantánea, filtros por modo, **nivel de comercio**, capacidad TEU/unidad, tipo de carga, solo rutas con alertas geopolíticas, ordenación (relevancia, distancia, duración, nombre) y botón `"Ver en mapa"` o `"Simular"`.

---

### C. Rutas Principales y Puntos Críticos Globales (`Rutas Principales` · `MajorCorridorsView.tsx`)

Módulo didáctico interactivo diseñado para analizar en el aula las grandes arterias del comercio mundial sin consumir cuota de APIs externas (geometrías precalculadas en servidor sobre MARNET, Natural Earth Rail, arcos ortodrómicos y corredores viales), con **panel lateral tipo *drawer* homologado al de Estructuras Logísticas y Simulador** (buscador instantáneo, pestañas por modo con conteo, listado limpio de tarjetas clicables, vista de ficha didáctica con botón *«← Volver al listado»*, ocultación opcional del panel y *auto-scroll* al pinchar líneas o estrechos en el mapa):

1. **29 Grandes Corredores Globales por Modo**:
   - **Marítimo (9)**: *Asia–Europa vía Malaca y Suez*, *Alternativa Cabo de Buena Esperanza (+6.500 km)*, *Golfo Pérsico–Asia vía Estrecho de Ormuz*, *Transpacífico Shanghái–Los Ángeles*, *Asia–Costa Este EE. UU. vía Canal de Panamá*, *Mar Negro–Mediterráneo vía Bósforo*, *Transatlántico Norte (Rotterdam–Dover–Nueva York)*, *Corredor Atlántico Europa–Mercosur (Rotterdam–Algeciras–Santos)* y *Arco Pacífico LatAm–Asia (Callao–Shanghái)*.
   - **Ferrocarril (9)**: *Nueva Ruta de la Seda (Xi’an–Duisburg)*, *Corredor Mediterráneo–Rin TEN-T (Valencia–Duisburg)*, *Corredor Atlántico TEN-T (Madrid–Irún–París–Rotterdam)*, *Corredor Scan–Med TEN-T (Gotemburgo–Múnich–Brenner–Verona)*, *Corredor Rin–Danubio–Bósforo (Duisburg–Budapest–Estambul)*, *Corredor Agroindustrial Brasil (Rondonópolis–Puerto de Santos)*, *Corredor Interoceánico Istmo de Tehuantepec (Salina Cruz–Coatzacoalcos)*, *Troncal Belgrano/NCA Agroexportadora (Córdoba–Rosario)* y *Puente Terrestre Double-Stack de EE. UU. (Los Ángeles–Chicago–Nueva York)*.
   - **Carretera Internacional (6)**: *Corredor Frigorífico Ibérico–Centroeuropeo (Almería–La Jonquera–Lyon–Fráncfort)*, *Autovía Atlántica HGV (Algeciras–Madrid–Irún–París–Rotterdam)*, *Eje Transalpino Rin–San Gotardo (Rotterdam–Basilea–Milán)*, *Autopista Sudeste Europa–Turquía (Fráncfort–Budapest–Sofía–Estambul)*, *Corredor Bioceánico Mercosur–Andes (São Paulo–Buenos Aires–Paso Los Libertadores–Santiago)* y *Autopista Industrial T-MEC / NAFTA (Monterrey–Laredo–Chicago)*.
   - **Aéreo Carguero (5)**: *Troncal Asia–Europa evitando espacio aéreo ruso (HKG–DOH–FRA)*, *Puente Transpacífico vía Anchorage (HKG–ANC–MEM)*, *Puente perecederos y farma LatAm–Europa (BOG–MAD)*, *Puente Transatlántico de Carga (Ámsterdam–Chicago)* y *Hub Florícola/Perecederos Américas (Bogotá–Miami)*.
2. **13 Puntos Críticos (*Chokepoints*: Estrechos, Canales y Pasos Fronterizos)**:
   - Incluye **Estrecho de Ormuz**, **Canal de Suez**, **Bab el-Mandeb**, **Canal de Panamá**, **Estrecho de Malaca**, **Estrecho de Gibraltar**, **Bósforo/Dardanelos**, **Estrecho de Dover**, **Cabo de Buena Esperanza**, **Frontera Ferroviaria Małaszewicze/Brest (`1435↔1520 mm`)**, **Frontera Ferroviaria y Viaria de Irún/Hendaya (`1668↔1435 mm`)**, **Paso Terrestre de Laredo** y **Paso Internacional Cristo Redentor / Los Libertadores (Andes)**.
   - Permite hacer zoom directo a cada canal, estrecho o paso alpino/andino, alternar **vista satélite híbrida o cualquier estilo de mapa**, consultar cuota de comercio mundial, límites de buque/ancho, impacto en caso de bloqueo y cargar cualquier corredor directamente en el **Simulador**.

---

### D. Inteligencia Geopolítica, Sanciones y Verificador de Noticias (`RouteRiskAndNewsPanel.tsx`)

1. **Detección determinista de riesgos y sanciones (coste 0)**:
   - Restricciones vigentes de espacio aéreo y corredores UE/EE. UU.–Rusia/Bielorrusia.
   - Alertas informativas al cruzar puntos estratégicos sensibles (**Mar Rojo / Bab el-Mandeb**, **Estrecho de Ormuz**, **Mar Negro**, **Canal de Suez**, **Canal de Panamá**).
2. **Verificador de Noticias en Vivo con IA (`/api/ai/route-news-check`)**:
   - Botón **exclusivamente manual bajo demanda** (*"Comprobar incidencias actuales"*) para evitar cualquier consumo automático de Gemini API.
   - Utiliza **Gemini + Google Search Grounding** con pensamiento ligero y caché en servidor de **6 horas** por corredor y modo.
   - Devuelve estado operativo (`NORMAL`, `PRECAUCION`, `RESTRINGIDA`, `CERRADA`), resumen en español, puntos clave y enlaces a fuentes web reales.

---

## 3. Transparencia de Datos: Fuentes Reales vs. Modelos Educativos

| Dato en la App | Origen / Naturaleza |
| :--- | :--- |
| **Geometría de carreteras y distancias viales** | **Real API**: Google Maps Platform (Places API & Routes API v2). |
| **Trazado navegable marítimo y canales** | **Real Graph**: Red MARNET (`searoute-ts`) sobre topografía oceánica mundial. |
| **Jerarquía de conexiones portuarias (Hubs, Feeders, Islas y Granel)** | **Topología realista curada (coste 0 €)**: Basada en estructura real de líneas regulares UNCTAD / Eurostat (`mar_go`) / Puertos del Estado / APDL: separa hubs oceánicos (~85), puertos *feeder* / *short-sea* (~120), cabotaje insular estricto (Azores vía Lisboa/Leixões, Baleares vía BCN/VLC/ALC…) y puertos industriales *tramp* bajo demanda (Avilés, Ferrol, Pasaia…). |
| **Trazado ferroviario físico** | **Real Graph**: Cartografía ferroviaria global Natural Earth (`ne_10m_railroads`). |
| **Conexiones aéreas y aerolíneas** | **Real Dataset**: `Jonty/airline-route-data` (actualización semanal) + respaldo OpenFlights. |
| **Noticias recientes sobre bloqueos/sanciones** | **Real Web Search**: Gemini con Google Search Grounding bajo demanda. |
| **Tráfico anual de puertos (M TEU/año)** | **Referencia pública**: Benchmarks históricos UNCTAD / World Shipping Council (no telemetría portuaria en vivo). |
| **Frecuencias semanales, horarios de salida, costes (€) y CO₂** | **Modelo educativo paramétrico**: Estimaciones orientativas basadas en categoría operativa del puerto/hub, distancia, tipo de buque/tren/aeronave y factores de emisión estándar europeos (sin conexión a APIs comerciales de pago de navieras). |

---

## 4. Endpoints del Backend (`server.ts`)

| Endpoint | Método | Función |
| :--- | :--- | :--- |
| `/api/maps/bootstrap` | `GET` | Expone de forma segura la clave pública de Maps si el cliente no la recibe en build. |
| `/api/providers/status` | `GET` | Estado de los motores de carretera, ferrocarril, marítimo y aéreo. |
| `/api/maps/places-autocomplete` | `POST` | Proxy de autocompletado de lugares (Google Places). |
| `/api/maps/places-resolve` | `POST` | Resolución de coordenadas y dirección por texto libre. |
| `/api/maps/places-hubs` | `POST` | Descubrimiento de hubs cercanos (puertos, aeropuertos, estaciones) para el simulador. |
| `/api/maps/routes-compute` | `POST` | Cálculo de ruta real por carretera con polilínea y peajes (Routes API v2). |
| `/api/providers/air-route` | `POST` | Cálculo de itinerario aéreo directo o con escalas sobre el grafo global vigente. |
| `/api/providers/sea-optimize` | `POST` | Selección inteligente de pares de puertos + cálculo oceánico óptimo MARNET. |
| `/api/providers/sea-route` | `POST` | Trazado MARNET directo entre coordenadas portuarias concretas. |
| `/api/providers/rail-route` | `POST` | Enrutamiento ferroviario real por la red física de vías. |
| `/api/providers/rail-optimize` | `POST` | Optimizador ferroviario intermodal: selecciona terminales reales de Estructuras Logísticas y descompone la ruta en escalas y cambios de ancho (`1668 / 1435 / 1520 mm`). |
| `/api/corridors/major` | `GET` | Devuelve en memoria los 29 grandes corredores globales por modo (mar, ferrocarril EU/LatAm/US/Asia, carretera EU/LatAm/NAFTA y aéreo) y los 13 puntos críticos estratégicos (coste cero de cuota). |
| `/api/structures/discover` | `POST` | Descubrimiento paginado o por viewport de puertos, tren, aeropuertos y terminales logísticas (con filtros dinámicos). |
| `/api/structures/connections` | `POST` | Cálculo completo de conexiones salientes desde cualquier estructura con duración, nivel de comercio, TEU/eq. y frecuencia. |
| `/api/ai/route-news-check` | `POST` | Agente IA bajo demanda con búsqueda web cacheada para detectar incidencias o sanciones actuales. |

---

## 5. Variables de Entorno

Definidas en `.env.example` (nunca publicar secretos reales en el repositorio):

- `PORT`: Puerto del servidor HTTP (por defecto `3000`).
- `VITE_GOOGLE_MAPS_API_KEY` / `GOOGLE_MAPS_API_KEY`: Clave de Google Maps Platform (Maps JS, Places, Routes).
- `GEMINI_API_KEY`: Clave de Gemini API para el verificador manual bajo demanda de noticias e incidencias.

---

## 6. Guía Rápida de Uso en Clase

1. **Explicar cuellos de botella mundiales (Ormuz, Panamá, Suez, Malaca, Cabo de Buena Esperanza)**:
   - Abrir la pestaña **Rutas Principales** → alternar entre *Corredores por modo* y *Estrechos y canales*.
   - Comparar visualmente en el mapa la ruta **Asia–Europa vía Suez** (~19.500 km, 27–32 d) frente al desvío por el **Cabo de Buena Esperanza** (~26.000 km, 38–44 d), o hacer clic en el **Estrecho de Ormuz** / **Canal de Panamá** y activar la vista satélite híbrida para inspeccionar su angostura real.
2. **Explicar jerarquía de nodos y conectividad global**:
   - Abrir **Estructuras Logísticas → Mapa Interactivo** → usar **Filtros** → seleccionar **Puertos** → pinchar **Puerto de Rotterdam (`NLRTM`)** o **Valencia (`ESVLC`)** → *"Ver conexiones desde aquí"*.
   - Filtrar por **Nivel de comercio = Troncal / Muy Alto** para distinguir las grandes autopistas marítimas (ULCV `14k–24k TEU`) de las líneas feeder regionales.
3. **Analizar cadenas intermodales reales, cambios de ancho ferroviario y descansos del camionero**:
   - Ir a **Simulador** e introducir una ruta terrestre/continental larga como **Albacete → Moscú** o **Almería → Fráncfort**:
     - En **Ferrocarril**, observar cómo la mercancía va en camión desde Albacete a una terminal intermodal real (*Valencia Fuente de San Luis* o *Madrid-Abroñigal*), encadena escalas ferroviarias por Europa (*Portbou 1668↔1435 mm*, *Lyon*, *Mannheim/Berlín*, *Małaszewicze 1435↔1520 mm*, *Minsk*) hasta *Moscú Vorsino* y activa automáticamente las alertas de sanciones fronterizas.
     - En **Carretera**, observar los pins `P1, P2…` con las paradas estimadas de **descanso obligatorio Reg. (CE) 561/2006** (`45 min` / `11 h`) y el vínculo con plataformas logísticas *cross-dock* si se selecciona grupaje `LTL`.
