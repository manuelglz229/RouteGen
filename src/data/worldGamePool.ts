import type { CargoType } from '../types/logistics';
import type {
  LabLoadUnit,
  Ra2Hub,
  Ra2IncotermOption,
  Ra2Mission,
} from './ra2Cases';

export interface CitySeed {
  city: string;
  country: string;
  region: 'UE' | 'Asia' | 'América' | 'MENA';
  lat: number;
  lng: number;
  tags?: Array<'rail' | 'fluvial' | 'port' | 'air' | 'inland'>;
}

// 410+ Global Cities, Industrial Zones, Dry Ports, Rail Hubs & River Cities
const WORLD_CITIES_RAW: CitySeed[] = [
  // España y Portugal (52)
  { city: 'Madrid', country: 'España', region: 'UE', lat: 40.4168, lng: -3.7038, tags: ['rail', 'air', 'inland'] },
  { city: 'Coslada (Madrid)', country: 'España', region: 'UE', lat: 40.4272, lng: -3.5419, tags: ['rail', 'inland'] },
  { city: 'Azuqueca de Henares', country: 'España', region: 'UE', lat: 40.5735, lng: -3.2662, tags: ['rail', 'inland'] },
  { city: 'Barcelona', country: 'España', region: 'UE', lat: 41.3851, lng: 2.1734, tags: ['rail', 'port', 'air'] },
  { city: 'Valencia', country: 'España', region: 'UE', lat: 39.4699, lng: -0.3763, tags: ['rail', 'port'] },
  { city: 'Bilbao', country: 'España', region: 'UE', lat: 43.263, lng: -2.935, tags: ['rail', 'port'] },
  { city: 'Zaragoza', country: 'España', region: 'UE', lat: 41.6488, lng: -0.8891, tags: ['rail', 'air', 'inland'] },
  { city: 'Sevilla', country: 'España', region: 'UE', lat: 37.3891, lng: -5.9845, tags: ['rail', 'fluvial', 'inland'] },
  { city: 'Algeciras', country: 'España', region: 'UE', lat: 36.1408, lng: -5.4562, tags: ['rail', 'port'] },
  { city: 'Vigo', country: 'España', region: 'UE', lat: 42.2406, lng: -8.7207, tags: ['port', 'rail'] },
  { city: 'Málaga', country: 'España', region: 'UE', lat: 36.7213, lng: -4.4214, tags: ['port', 'air'] },
  { city: 'Murcia', country: 'España', region: 'UE', lat: 37.9922, lng: -1.1307, tags: ['rail', 'inland'] },
  { city: 'Alicante', country: 'España', region: 'UE', lat: 38.3452, lng: -0.481, tags: ['port', 'inland'] },
  { city: 'Tarragona', country: 'España', region: 'UE', lat: 41.1189, lng: 1.2445, tags: ['rail', 'port'] },
  { city: 'Gijón', country: 'España', region: 'UE', lat: 43.5322, lng: -5.6611, tags: ['port', 'rail'] },
  { city: 'A Coruña', country: 'España', region: 'UE', lat: 43.3623, lng: -8.4115, tags: ['port'] },
  { city: 'Valladolid', country: 'España', region: 'UE', lat: 41.6523, lng: -4.7245, tags: ['rail', 'inland'] },
  { city: 'Pamplona', country: 'España', region: 'UE', lat: 42.8125, lng: -1.6458, tags: ['rail', 'inland'] },
  { city: 'Vitoria-Gasteiz', country: 'España', region: 'UE', lat: 42.8467, lng: -2.6716, tags: ['rail', 'air', 'inland'] },
  { city: 'Irún', country: 'España', region: 'UE', lat: 43.3401, lng: -1.7975, tags: ['rail', 'inland'] },
  { city: 'Castellón', country: 'España', region: 'UE', lat: 39.9864, lng: -0.0513, tags: ['port'] },
  { city: 'Almería', country: 'España', region: 'UE', lat: 36.834, lng: -2.4637, tags: ['port'] },
  { city: 'Cartagena', country: 'España', region: 'UE', lat: 37.6257, lng: -0.9966, tags: ['port'] },
  { city: 'Las Palmas', country: 'España', region: 'UE', lat: 28.1235, lng: -15.4363, tags: ['port', 'air'] },
  { city: 'Santa Cruz de Tenerife', country: 'España', region: 'UE', lat: 28.4636, lng: -16.2518, tags: ['port'] },
  { city: 'Getafe', country: 'España', region: 'UE', lat: 40.3083, lng: -3.7327, tags: ['inland'] },
  { city: 'Alcázar de San Juan', country: 'España', region: 'UE', lat: 39.39, lng: -3.2076, tags: ['rail', 'inland'] },
  { city: 'Burgos', country: 'España', region: 'UE', lat: 42.3439, lng: -3.6969, tags: ['rail', 'inland'] },
  { city: 'Miranda de Ebro', country: 'España', region: 'UE', lat: 42.6865, lng: -2.9467, tags: ['rail', 'inland'] },
  { city: 'Badajoz', country: 'España', region: 'UE', lat: 38.8794, lng: -6.9707, tags: ['rail', 'inland'] },
  { city: 'Lleida', country: 'España', region: 'UE', lat: 41.6176, lng: 0.62, tags: ['inland'] },
  { city: 'Elche', country: 'España', region: 'UE', lat: 38.2699, lng: -0.7126, tags: ['inland'] },
  { city: 'Córdoba', country: 'España', region: 'UE', lat: 37.8882, lng: -4.7794, tags: ['rail', 'inland'] },
  { city: 'Antequera', country: 'España', region: 'UE', lat: 37.0194, lng: -4.5612, tags: ['rail', 'inland'] },
  { city: 'Huelva', country: 'España', region: 'UE', lat: 37.2614, lng: -6.9447, tags: ['port'] },
  { city: 'Cádiz', country: 'España', region: 'UE', lat: 36.5271, lng: -6.2886, tags: ['port', 'fluvial'] },
  { city: 'Santander', country: 'España', region: 'UE', lat: 43.4623, lng: -3.8099, tags: ['port'] },
  { city: 'Oviedo', country: 'España', region: 'UE', lat: 43.3619, lng: -5.8494, tags: ['inland'] },
  { city: 'León', country: 'España', region: 'UE', lat: 42.5987, lng: -5.5671, tags: ['rail', 'inland'] },
  { city: 'Salamanca', country: 'España', region: 'UE', lat: 40.9701, lng: -5.6635, tags: ['rail', 'inland'] },
  { city: 'Toledo', country: 'España', region: 'UE', lat: 39.8628, lng: -4.0273, tags: ['inland'] },
  { city: 'Albacete', country: 'España', region: 'UE', lat: 38.9943, lng: -1.8585, tags: ['rail', 'inland'] },
  { city: 'Girona', country: 'España', region: 'UE', lat: 41.9794, lng: 2.8214, tags: ['rail', 'inland'] },
  { city: 'Logroño', country: 'España', region: 'UE', lat: 42.4627, lng: -2.4449, tags: ['inland'] },
  { city: 'Jaén', country: 'España', region: 'UE', lat: 37.7796, lng: -3.7849, tags: ['inland'] },
  { city: 'Granada', country: 'España', region: 'UE', lat: 37.1773, lng: -3.5986, tags: ['inland'] },
  { city: 'Lisboa', country: 'Portugal', region: 'UE', lat: 38.7223, lng: -9.1393, tags: ['rail', 'port', 'air'] },
  { city: 'Oporto', country: 'Portugal', region: 'UE', lat: 41.1579, lng: -8.6291, tags: ['port', 'rail'] },
  { city: 'Sines', country: 'Portugal', region: 'UE', lat: 37.9562, lng: -8.8698, tags: ['port', 'rail'] },
  { city: 'Braga', country: 'Portugal', region: 'UE', lat: 41.5454, lng: -8.4265, tags: ['inland'] },
  { city: 'Coímbra', country: 'Portugal', region: 'UE', lat: 40.2033, lng: -8.4103, tags: ['inland'] },
  { city: 'Aveiro', country: 'Portugal', region: 'UE', lat: 40.6405, lng: -8.6538, tags: ['port'] },

  // Resto de Europa (128)
  { city: 'París', country: 'Francia', region: 'UE', lat: 48.8566, lng: 2.3522, tags: ['rail', 'fluvial', 'air'] },
  { city: 'Lyon', country: 'Francia', region: 'UE', lat: 45.764, lng: 4.8357, tags: ['rail', 'inland'] },
  { city: 'Marsella', country: 'Francia', region: 'UE', lat: 43.2965, lng: 5.3698, tags: ['port', 'rail'] },
  { city: 'El Havre', country: 'Francia', region: 'UE', lat: 49.4944, lng: 0.1079, tags: ['port', 'fluvial', 'rail'] },
  { city: 'Ruán', country: 'Francia', region: 'UE', lat: 49.4432, lng: 1.0999, tags: ['fluvial', 'port'] },
  { city: 'Toulouse', country: 'Francia', region: 'UE', lat: 43.6047, lng: 1.4442, tags: ['air', 'rail'] },
  { city: 'Burdeos', country: 'Francia', region: 'UE', lat: 44.8378, lng: -0.5792, tags: ['rail', 'port'] },
  { city: 'Perpiñán (Le Boulou)', country: 'Francia', region: 'UE', lat: 42.5264, lng: 2.8352, tags: ['rail', 'inland'] },
  { city: 'Lille', country: 'Francia', region: 'UE', lat: 50.6292, lng: 3.0573, tags: ['rail', 'inland'] },
  { city: 'Dunkerque', country: 'Francia', region: 'UE', lat: 51.0344, lng: 2.3768, tags: ['port', 'rail'] },
  { city: 'Estrasburgo', country: 'Francia', region: 'UE', lat: 48.5734, lng: 7.7521, tags: ['fluvial', 'rail'] },
  { city: 'Metz', country: 'Francia', region: 'UE', lat: 49.1193, lng: 6.1757, tags: ['rail', 'inland'] },
  { city: 'Nancy', country: 'Francia', region: 'UE', lat: 48.6921, lng: 6.1844, tags: ['inland'] },
  { city: 'Dijon', country: 'Francia', region: 'UE', lat: 47.322, lng: 5.0415, tags: ['rail', 'inland'] },
  { city: 'Reims', country: 'Francia', region: 'UE', lat: 49.2583, lng: 4.0317, tags: ['inland'] },
  { city: 'Orleans', country: 'Francia', region: 'UE', lat: 47.9029, lng: 1.9093, tags: ['inland'] },
  { city: 'Clermont-Ferrand', country: 'Francia', region: 'UE', lat: 45.7772, lng: 3.087, tags: ['inland'] },
  { city: 'Grenoble', country: 'Francia', region: 'UE', lat: 45.1885, lng: 5.7245, tags: ['inland'] },
  { city: 'Nantes', country: 'Francia', region: 'UE', lat: 47.2184, lng: -1.5536, tags: ['port', 'rail'] },
  { city: 'Róterdam', country: 'Países Bajos', region: 'UE', lat: 51.9244, lng: 4.4777, tags: ['port', 'fluvial', 'rail'] },
  { city: 'Ámsterdam', country: 'Países Bajos', region: 'UE', lat: 52.3676, lng: 4.9041, tags: ['port', 'air', 'rail'] },
  { city: 'Venlo', country: 'Países Bajos', region: 'UE', lat: 51.3704, lng: 6.1724, tags: ['rail', 'inland'] },
  { city: 'Eindhoven', country: 'Países Bajos', region: 'UE', lat: 51.4416, lng: 5.4697, tags: ['inland'] },
  { city: 'Utrecht', country: 'Países Bajos', region: 'UE', lat: 52.0907, lng: 5.1214, tags: ['rail', 'inland'] },
  { city: 'Amberes', country: 'Bélgica', region: 'UE', lat: 51.2194, lng: 4.4025, tags: ['port', 'fluvial', 'rail'] },
  { city: 'Bruselas', country: 'Bélgica', region: 'UE', lat: 50.8503, lng: 4.3517, tags: ['air', 'rail', 'inland'] },
  { city: 'Lieja', country: 'Bélgica', region: 'UE', lat: 50.6326, lng: 5.5797, tags: ['air', 'rail', 'fluvial'] },
  { city: 'Gante', country: 'Bélgica', region: 'UE', lat: 51.0543, lng: 3.7174, tags: ['port', 'fluvial'] },
  { city: 'Zeebrugge', country: 'Bélgica', region: 'UE', lat: 51.3312, lng: 3.2082, tags: ['port', 'rail'] },
  { city: 'Luxemburgo (Bettembourg)', country: 'Luxemburgo', region: 'UE', lat: 49.5037, lng: 6.1014, tags: ['rail', 'air', 'inland'] },
  { city: 'Hamburgo', country: 'Alemania', region: 'UE', lat: 53.5511, lng: 9.9937, tags: ['port', 'rail', 'fluvial'] },
  { city: 'Bremen', country: 'Alemania', region: 'UE', lat: 53.0793, lng: 8.8017, tags: ['port', 'rail'] },
  { city: 'Bremerhaven', country: 'Alemania', region: 'UE', lat: 53.5396, lng: 8.5809, tags: ['port', 'rail'] },
  { city: 'Duisburgo', country: 'Alemania', region: 'UE', lat: 51.4344, lng: 6.7623, tags: ['rail', 'fluvial', 'inland'] },
  { city: 'Dortmund', country: 'Alemania', region: 'UE', lat: 51.5136, lng: 7.4653, tags: ['rail', 'inland'] },
  { city: 'Fráncfort', country: 'Alemania', region: 'UE', lat: 50.1109, lng: 8.6821, tags: ['air', 'rail', 'inland'] },
  { city: 'Múnich', country: 'Alemania', region: 'UE', lat: 48.1351, lng: 11.582, tags: ['rail', 'air', 'inland'] },
  { city: 'Berlín', country: 'Alemania', region: 'UE', lat: 52.52, lng: 13.405, tags: ['rail', 'air', 'inland'] },
  { city: 'Colonia', country: 'Alemania', region: 'UE', lat: 50.9375, lng: 6.9603, tags: ['fluvial', 'rail', 'air'] },
  { city: 'Leipzig', country: 'Alemania', region: 'UE', lat: 51.3397, lng: 12.3731, tags: ['air', 'rail', 'inland'] },
  { city: 'Dresde', country: 'Alemania', region: 'UE', lat: 51.0504, lng: 13.7373, tags: ['rail', 'inland'] },
  { city: 'Hannover', country: 'Alemania', region: 'UE', lat: 52.3759, lng: 9.732, tags: ['rail', 'inland'] },
  { city: 'Magdeburgo', country: 'Alemania', region: 'UE', lat: 52.1205, lng: 11.6276, tags: ['fluvial', 'rail'] },
  { city: 'Stuttgart', country: 'Alemania', region: 'UE', lat: 48.7758, lng: 9.1829, tags: ['rail', 'inland'] },
  { city: 'Núremberg', country: 'Alemania', region: 'UE', lat: 49.4521, lng: 11.0767, tags: ['rail', 'inland'] },
  { city: 'Mannheim', country: 'Alemania', region: 'UE', lat: 49.4875, lng: 8.466, tags: ['fluvial', 'rail'] },
  { city: 'Karlsruhe', country: 'Alemania', region: 'UE', lat: 49.0069, lng: 8.4037, tags: ['fluvial', 'rail'] },
  { city: 'Kassel', country: 'Alemania', region: 'UE', lat: 51.3127, lng: 9.4797, tags: ['inland'] },
  { city: 'Augsburgo', country: 'Alemania', region: 'UE', lat: 48.3705, lng: 10.8978, tags: ['inland'] },
  { city: 'Ratisbona', country: 'Alemania', region: 'UE', lat: 49.0134, lng: 12.1016, tags: ['fluvial', 'rail'] },
  { city: 'Ulm', country: 'Alemania', region: 'UE', lat: 48.4011, lng: 9.9876, tags: ['rail', 'inland'] },
  { city: 'Milán', country: 'Italia', region: 'UE', lat: 45.4642, lng: 9.19, tags: ['rail', 'air', 'inland'] },
  { city: 'Novara', country: 'Italia', region: 'UE', lat: 45.4469, lng: 8.6219, tags: ['rail', 'inland'] },
  { city: 'Génova', country: 'Italia', region: 'UE', lat: 44.4056, lng: 8.9463, tags: ['port', 'rail'] },
  { city: 'La Spezia', country: 'Italia', region: 'UE', lat: 44.1025, lng: 9.8241, tags: ['port', 'rail'] },
  { city: 'Trieste', country: 'Italia', region: 'UE', lat: 45.6495, lng: 13.7768, tags: ['port', 'rail'] },
  { city: 'Venecia', country: 'Italia', region: 'UE', lat: 45.4408, lng: 12.3155, tags: ['port', 'rail'] },
  { city: 'Padua', country: 'Italia', region: 'UE', lat: 45.4064, lng: 11.8768, tags: ['rail', 'inland'] },
  { city: 'Bolonia', country: 'Italia', region: 'UE', lat: 44.4949, lng: 11.3426, tags: ['rail', 'inland'] },
  { city: 'Turín', country: 'Italia', region: 'UE', lat: 45.0703, lng: 7.6869, tags: ['rail', 'inland'] },
  { city: 'Verona', country: 'Italia', region: 'UE', lat: 45.4384, lng: 10.9916, tags: ['rail', 'inland'] },
  { city: 'Brescia', country: 'Italia', region: 'UE', lat: 45.5416, lng: 10.2118, tags: ['rail', 'inland'] },
  { city: 'Nápoles', country: 'Italia', region: 'UE', lat: 40.8518, lng: 14.2681, tags: ['port'] },
  { city: 'Bari', country: 'Italia', region: 'UE', lat: 41.1171, lng: 16.8719, tags: ['port'] },
  { city: 'Parma', country: 'Italia', region: 'UE', lat: 44.8015, lng: 10.3279, tags: ['inland'] },
  { city: 'Bérgamo', country: 'Italia', region: 'UE', lat: 45.6983, lng: 9.6773, tags: ['inland'] },
  { city: 'Roma', country: 'Italia', region: 'UE', lat: 41.9028, lng: 12.4964, tags: ['air', 'inland'] },
  { city: 'Basilea', country: 'Suiza', region: 'UE', lat: 47.5596, lng: 7.5886, tags: ['fluvial', 'rail'] },
  { city: 'Zúrich', country: 'Suiza', region: 'UE', lat: 47.3769, lng: 8.5417, tags: ['air', 'rail'] },
  { city: 'Ginebra', country: 'Suiza', region: 'UE', lat: 46.2044, lng: 6.1432, tags: ['air', 'inland'] },
  { city: 'Berna', country: 'Suiza', region: 'UE', lat: 46.948, lng: 7.4474, tags: ['inland'] },
  { city: 'Viena', country: 'Austria', region: 'UE', lat: 48.2082, lng: 16.3738, tags: ['fluvial', 'rail', 'air'] },
  { city: 'Linz', country: 'Austria', region: 'UE', lat: 48.3069, lng: 14.2858, tags: ['fluvial', 'rail'] },
  { city: 'Graz', country: 'Austria', region: 'UE', lat: 47.0707, lng: 15.4395, tags: ['rail', 'inland'] },
  { city: 'Salzburgo', country: 'Austria', region: 'UE', lat: 47.8095, lng: 13.055, tags: ['rail', 'inland'] },
  { city: 'Innsbruck', country: 'Austria', region: 'UE', lat: 47.2692, lng: 11.4041, tags: ['rail', 'inland'] },
  { city: 'Praga', country: 'Chequia', region: 'UE', lat: 50.0755, lng: 14.4378, tags: ['rail', 'air', 'inland'] },
  { city: 'Brno', country: 'Chequia', region: 'UE', lat: 49.1951, lng: 16.6068, tags: ['rail', 'inland'] },
  { city: 'Ostrava', country: 'Chequia', region: 'UE', lat: 49.8209, lng: 18.2625, tags: ['rail', 'inland'] },
  { city: 'Pilsen', country: 'Chequia', region: 'UE', lat: 49.7384, lng: 13.3736, tags: ['rail', 'inland'] },
  { city: 'Varsovia', country: 'Polonia', region: 'UE', lat: 52.2297, lng: 21.0122, tags: ['rail', 'air', 'inland'] },
  { city: 'Gdansk', country: 'Polonia', region: 'UE', lat: 54.352, lng: 18.6466, tags: ['port', 'rail'] },
  { city: 'Gdynia', country: 'Polonia', region: 'UE', lat: 54.5189, lng: 18.5305, tags: ['port', 'rail'] },
  { city: 'Lodz', country: 'Polonia', region: 'UE', lat: 51.7592, lng: 19.456, tags: ['rail', 'inland'] },
  { city: 'Breslavia', country: 'Polonia', region: 'UE', lat: 51.1079, lng: 17.0385, tags: ['rail', 'inland'] },
  { city: 'Cracovia', country: 'Polonia', region: 'UE', lat: 50.0647, lng: 19.945, tags: ['rail', 'inland'] },
  { city: 'Katowice', country: 'Polonia', region: 'UE', lat: 50.2649, lng: 19.0238, tags: ['rail', 'inland'] },
  { city: 'Poznan', country: 'Polonia', region: 'UE', lat: 52.4064, lng: 16.9252, tags: ['rail', 'inland'] },
  { city: 'Małaszewicze (Terespol)', country: 'Polonia', region: 'UE', lat: 52.0279, lng: 23.5271, tags: ['rail', 'inland'] },
  { city: 'Budapest', country: 'Hungría', region: 'UE', lat: 47.4979, lng: 19.0402, tags: ['fluvial', 'rail', 'air'] },
  { city: 'Győr', country: 'Hungría', region: 'UE', lat: 47.6875, lng: 17.6504, tags: ['rail', 'inland'] },
  { city: 'Bratislava', country: 'Eslovaquia', region: 'UE', lat: 48.1486, lng: 17.1077, tags: ['fluvial', 'rail'] },
  { city: 'Košice', country: 'Eslovaquia', region: 'UE', lat: 48.7164, lng: 21.2611, tags: ['rail', 'inland'] },
  { city: 'Bucarest', country: 'Rumanía', region: 'UE', lat: 44.4268, lng: 26.1025, tags: ['rail', 'air', 'inland'] },
  { city: 'Cluj-Napoca', country: 'Rumanía', region: 'UE', lat: 46.7712, lng: 23.6236, tags: ['inland'] },
  { city: 'Timișoara', country: 'Rumanía', region: 'UE', lat: 45.7489, lng: 21.2087, tags: ['rail', 'inland'] },
  { city: 'Constanza', country: 'Rumanía', region: 'UE', lat: 44.1598, lng: 28.6348, tags: ['port', 'fluvial', 'rail'] },
  { city: 'Sofía', country: 'Bulgaria', region: 'UE', lat: 42.6977, lng: 23.3219, tags: ['rail', 'inland'] },
  { city: 'Burgas', country: 'Bulgaria', region: 'UE', lat: 42.5048, lng: 27.4626, tags: ['port'] },
  { city: 'Atenas', country: 'Grecia', region: 'UE', lat: 37.9838, lng: 23.7275, tags: ['port', 'air'] },
  { city: 'Salónica', country: 'Grecia', region: 'UE', lat: 40.6401, lng: 22.9444, tags: ['port', 'rail'] },
  { city: 'Liubliana', country: 'Eslovenia', region: 'UE', lat: 46.0569, lng: 14.5058, tags: ['rail', 'inland'] },
  { city: 'Koper', country: 'Eslovenia', region: 'UE', lat: 45.5481, lng: 13.7302, tags: ['port', 'rail'] },
  { city: 'Zagreb', country: 'Croacia', region: 'UE', lat: 45.815, lng: 15.9819, tags: ['rail', 'inland'] },
  { city: 'Rijeka', country: 'Croacia', region: 'UE', lat: 45.3271, lng: 14.4422, tags: ['port', 'rail'] },
  { city: 'Belgrado', country: 'Serbia', region: 'UE', lat: 44.7866, lng: 20.4489, tags: ['fluvial', 'rail'] },
  { city: 'Londres', country: 'Reino Unido', region: 'UE', lat: 51.5072, lng: -0.1276, tags: ['port', 'air', 'rail'] },
  { city: 'Felixstowe', country: 'Reino Unido', region: 'UE', lat: 51.9617, lng: 1.3512, tags: ['port', 'rail'] },
  { city: 'Southampton', country: 'Reino Unido', region: 'UE', lat: 50.9097, lng: -1.4044, tags: ['port', 'rail'] },
  { city: 'Birmingham', country: 'Reino Unido', region: 'UE', lat: 52.4862, lng: -1.8904, tags: ['rail', 'inland'] },
  { city: 'Leeds', country: 'Reino Unido', region: 'UE', lat: 53.8008, lng: -1.5491, tags: ['inland'] },
  { city: 'Mánchester', country: 'Reino Unido', region: 'UE', lat: 53.4808, lng: -2.2426, tags: ['air', 'rail', 'inland'] },
  { city: 'Glasgow', country: 'Reino Unido', region: 'UE', lat: 55.8642, lng: -4.2518, tags: ['port', 'inland'] },
  { city: 'Dublín', country: 'Irlanda', region: 'UE', lat: 53.3498, lng: -6.2603, tags: ['port', 'air'] },
  { city: 'Cork', country: 'Irlanda', region: 'UE', lat: 51.8985, lng: -8.4756, tags: ['port'] },
  { city: 'Copenhague', country: 'Dinamarca', region: 'UE', lat: 55.6761, lng: 12.5683, tags: ['port', 'air', 'rail'] },
  { city: 'Aarhus', country: 'Dinamarca', region: 'UE', lat: 56.1629, lng: 10.2039, tags: ['port', 'rail'] },
  { city: 'Gotemburgo', country: 'Suecia', region: 'UE', lat: 57.7089, lng: 11.9746, tags: ['port', 'rail'] },
  { city: 'Malmö', country: 'Suecia', region: 'UE', lat: 55.605, lng: 13.0038, tags: ['port', 'rail'] },
  { city: 'Estocolmo', country: 'Suecia', region: 'UE', lat: 59.3293, lng: 18.0686, tags: ['port', 'air', 'rail'] },
  { city: 'Oslo', country: 'Noruega', region: 'UE', lat: 59.9139, lng: 10.7522, tags: ['port', 'air', 'rail'] },
  { city: 'Bergen', country: 'Noruega', region: 'UE', lat: 60.3913, lng: 5.3221, tags: ['port'] },
  { city: 'Helsinki', country: 'Finlandia', region: 'UE', lat: 60.1699, lng: 24.9384, tags: ['port', 'air', 'rail'] },
  { city: 'Tampere', country: 'Finlandia', region: 'UE', lat: 61.4978, lng: 23.761, tags: ['inland'] },
  { city: 'Turku', country: 'Finlandia', region: 'UE', lat: 60.4518, lng: 22.2666, tags: ['port'] },
  { city: 'Tallin', country: 'Estonia', region: 'UE', lat: 59.437, lng: 24.7536, tags: ['port', 'rail'] },
  { city: 'Riga', country: 'Letonia', region: 'UE', lat: 56.9496, lng: 24.1052, tags: ['port', 'rail'] },
  { city: 'Kaunas', country: 'Lituania', region: 'UE', lat: 54.8985, lng: 23.9036, tags: ['rail', 'inland'] },
  { city: 'Klaipėda', country: 'Lituania', region: 'UE', lat: 55.7033, lng: 21.1443, tags: ['port', 'rail'] },

  // MENA y África (48)
  { city: 'Estambul', country: 'Turquía', region: 'MENA', lat: 41.0082, lng: 28.9784, tags: ['port', 'rail', 'air'] },
  { city: 'Bursa', country: 'Turquía', region: 'MENA', lat: 40.1885, lng: 29.061, tags: ['inland'] },
  { city: 'Ankara', country: 'Turquía', region: 'MENA', lat: 39.9334, lng: 32.8597, tags: ['rail', 'inland'] },
  { city: 'Esmirna', country: 'Turquía', region: 'MENA', lat: 38.4237, lng: 27.1428, tags: ['port', 'rail'] },
  { city: 'Mersin', country: 'Turquía', region: 'MENA', lat: 36.8121, lng: 34.6415, tags: ['port'] },
  { city: 'Gaziantep', country: 'Turquía', region: 'MENA', lat: 37.0662, lng: 37.3833, tags: ['inland'] },
  { city: 'Bakú', country: 'Azerbaiyán', region: 'MENA', lat: 40.4093, lng: 49.8671, tags: ['port', 'rail'] },
  { city: 'Tiflis', country: 'Georgia', region: 'MENA', lat: 41.7151, lng: 44.8271, tags: ['rail', 'inland'] },
  { city: 'Tánger', country: 'Marruecos', region: 'MENA', lat: 35.7595, lng: -5.834, tags: ['port'] },
  { city: 'Casablanca', country: 'Marruecos', region: 'MENA', lat: 33.5731, lng: -7.5898, tags: ['port', 'air', 'rail'] },
  { city: 'Kenitra', country: 'Marruecos', region: 'MENA', lat: 34.261, lng: -6.5802, tags: ['rail', 'inland'] },
  { city: 'Fez', country: 'Marruecos', region: 'MENA', lat: 34.0181, lng: -5.0078, tags: ['inland'] },
  { city: 'Agadir', country: 'Marruecos', region: 'MENA', lat: 30.4278, lng: -9.5981, tags: ['port'] },
  { city: 'Argel', country: 'Argelia', region: 'MENA', lat: 36.7538, lng: 3.0588, tags: ['port', 'air'] },
  { city: 'Orán', country: 'Argelia', region: 'MENA', lat: 35.6971, lng: -0.6308, tags: ['port'] },
  { city: 'Túnez', country: 'Túnez', region: 'MENA', lat: 36.8065, lng: 10.1815, tags: ['port', 'air'] },
  { city: 'Sfax', country: 'Túnez', region: 'MENA', lat: 34.7406, lng: 10.7603, tags: ['port'] },
  { city: 'Alejandría', country: 'Egipto', region: 'MENA', lat: 31.2001, lng: 29.9187, tags: ['port'] },
  { city: 'Puerto Saíd', country: 'Egipto', region: 'MENA', lat: 31.2653, lng: 32.3019, tags: ['port'] },
  { city: 'El Cairo', country: 'Egipto', region: 'MENA', lat: 30.0444, lng: 31.2357, tags: ['air', 'inland'] },
  { city: 'Yeda', country: 'Arabia Saudí', region: 'MENA', lat: 21.4858, lng: 39.1925, tags: ['port', 'air'] },
  { city: 'Riad', country: 'Arabia Saudí', region: 'MENA', lat: 24.7136, lng: 46.6753, tags: ['air', 'rail', 'inland'] },
  { city: 'Dammam', country: 'Arabia Saudí', region: 'MENA', lat: 26.4207, lng: 50.0888, tags: ['port', 'rail'] },
  { city: 'Dubái', country: 'EAU', region: 'MENA', lat: 25.2048, lng: 55.2708, tags: ['port', 'air'] },
  { city: 'Abu Dabi', country: 'EAU', region: 'MENA', lat: 24.4539, lng: 54.3773, tags: ['port', 'air'] },
  { city: 'Doha', country: 'Catar', region: 'MENA', lat: 25.2854, lng: 51.531, tags: ['port', 'air'] },
  { city: 'Mascate', country: 'Omán', region: 'MENA', lat: 23.588, lng: 58.3829, tags: ['port', 'air'] },
  { city: 'Salalah', country: 'Omán', region: 'MENA', lat: 17.0151, lng: 54.0924, tags: ['port'] },
  { city: 'Haifa', country: 'Israel', region: 'MENA', lat: 32.794, lng: 34.9896, tags: ['port'] },
  { city: 'Áqaba', country: 'Jordania', region: 'MENA', lat: 29.5321, lng: 35.0063, tags: ['port'] },
  { city: 'Dakar', country: 'Senegal', region: 'MENA', lat: 14.7167, lng: -17.4677, tags: ['port', 'air'] },
  { city: 'Abiyán', country: 'Costa de Marfil', region: 'MENA', lat: 5.36, lng: -4.0083, tags: ['port'] },
  { city: 'Tema / Acra', country: 'Ghana', region: 'MENA', lat: 5.6037, lng: -0.187, tags: ['port', 'air'] },
  { city: 'Lagos', country: 'Nigeria', region: 'MENA', lat: 6.5244, lng: 3.3792, tags: ['port', 'air'] },
  { city: 'Abuya', country: 'Nigeria', region: 'MENA', lat: 9.0765, lng: 7.3986, tags: ['inland'] },
  { city: 'Luanda', country: 'Angola', region: 'MENA', lat: -8.839, lng: 13.2894, tags: ['port'] },
  { city: 'Walvis Bay', country: 'Namibia', region: 'MENA', lat: -22.9575, lng: 14.5053, tags: ['port'] },
  { city: 'Windhoek', country: 'Namibia', region: 'MENA', lat: -22.5609, lng: 17.0658, tags: ['inland'] },
  { city: 'Ciudad del Cabo', country: 'Sudáfrica', region: 'MENA', lat: -33.9249, lng: 18.4241, tags: ['port', 'air'] },
  { city: 'Durban', country: 'Sudáfrica', region: 'MENA', lat: -29.8587, lng: 31.0218, tags: ['port', 'rail'] },
  { city: 'Johannesburgo', country: 'Sudáfrica', region: 'MENA', lat: -26.2041, lng: 28.0473, tags: ['air', 'rail', 'inland'] },
  { city: 'Pretoria', country: 'Sudáfrica', region: 'MENA', lat: -25.7479, lng: 28.2293, tags: ['inland'] },
  { city: 'Mombasa', country: 'Kenia', region: 'MENA', lat: -4.0435, lng: 39.6682, tags: ['port', 'rail'] },
  { city: 'Nairobi', country: 'Kenia', region: 'MENA', lat: -1.2921, lng: 36.8219, tags: ['air', 'rail', 'inland'] },
  { city: 'Dar es Salaam', country: 'Tanzania', region: 'MENA', lat: -6.7924, lng: 39.2083, tags: ['port', 'rail'] },
  { city: 'Yibuti', country: 'Yibuti', region: 'MENA', lat: 11.5721, lng: 43.1456, tags: ['port', 'rail'] },
  { city: 'Kigali', country: 'Ruanda', region: 'MENA', lat: -1.9441, lng: 30.0619, tags: ['inland'] },
  { city: 'Adís Abeba', country: 'Etiopía', region: 'MENA', lat: 9.032, lng: 38.7469, tags: ['air', 'rail', 'inland'] },

  // Asia y Oceanía (94)
  { city: 'Shanghái', country: 'China', region: 'Asia', lat: 31.2304, lng: 121.4737, tags: ['port', 'fluvial', 'air', 'rail'] },
  { city: 'Suzhou', country: 'China', region: 'Asia', lat: 31.2989, lng: 120.5853, tags: ['rail', 'inland'] },
  { city: 'Wuxi', country: 'China', region: 'Asia', lat: 31.4912, lng: 120.3119, tags: ['inland'] },
  { city: 'Nankín (Nanjing)', country: 'China', region: 'Asia', lat: 32.0603, lng: 118.7969, tags: ['fluvial', 'rail'] },
  { city: 'Hefei', country: 'China', region: 'Asia', lat: 31.8206, lng: 117.2272, tags: ['rail', 'inland'] },
  { city: 'Ningbo', country: 'China', region: 'Asia', lat: 29.8683, lng: 121.544, tags: ['port', 'rail'] },
  { city: 'Yiwu', country: 'China', region: 'Asia', lat: 29.3069, lng: 120.075, tags: ['rail', 'inland'] },
  { city: 'Shenzhen', country: 'China', region: 'Asia', lat: 22.5431, lng: 114.0579, tags: ['port', 'air', 'rail'] },
  { city: 'Cantón (Guangzhou)', country: 'China', region: 'Asia', lat: 23.1291, lng: 113.2644, tags: ['port', 'air', 'rail'] },
  { city: 'Dongguan', country: 'China', region: 'Asia', lat: 23.0207, lng: 113.7518, tags: ['inland'] },
  { city: 'Hong Kong', country: 'China', region: 'Asia', lat: 22.3193, lng: 114.1694, tags: ['port', 'air'] },
  { city: 'Qingdao', country: 'China', region: 'Asia', lat: 36.0671, lng: 120.3826, tags: ['port', 'rail'] },
  { city: 'Tianjin', country: 'China', region: 'Asia', lat: 39.3434, lng: 117.3616, tags: ['port', 'rail'] },
  { city: 'Xiamen', country: 'China', region: 'Asia', lat: 24.4798, lng: 118.0894, tags: ['port', 'rail'] },
  { city: 'Dalian', country: 'China', region: 'Asia', lat: 38.914, lng: 121.6147, tags: ['port', 'rail'] },
  { city: 'Shenyang', country: 'China', region: 'Asia', lat: 41.8057, lng: 123.4315, tags: ['rail', 'inland'] },
  { city: 'Chongqing', country: 'China', region: 'Asia', lat: 29.563, lng: 106.5516, tags: ['rail', 'fluvial', 'inland'] },
  { city: 'Wuhan', country: 'China', region: 'Asia', lat: 30.5928, lng: 114.3055, tags: ['fluvial', 'rail', 'inland'] },
  { city: 'Changsha', country: 'China', region: 'Asia', lat: 28.2282, lng: 112.9388, tags: ['rail', 'inland'] },
  { city: 'Chengdu', country: 'China', region: 'Asia', lat: 30.5728, lng: 104.0668, tags: ['rail', 'air', 'inland'] },
  { city: 'Xi’an', country: 'China', region: 'Asia', lat: 34.3416, lng: 108.9398, tags: ['rail', 'inland'] },
  { city: 'Zhengzhou', country: 'China', region: 'Asia', lat: 34.7466, lng: 113.6253, tags: ['rail', 'air', 'inland'] },
  { city: 'Urumqi', country: 'China', region: 'Asia', lat: 43.8256, lng: 87.6168, tags: ['rail', 'inland'] },
  { city: 'Pekín', country: 'China', region: 'Asia', lat: 39.9042, lng: 116.4074, tags: ['air', 'rail', 'inland'] },
  { city: 'Hangzhou', country: 'China', region: 'Asia', lat: 30.2741, lng: 120.1551, tags: ['air', 'inland'] },
  { city: 'Busan', country: 'Corea del Sur', region: 'Asia', lat: 35.1796, lng: 129.0756, tags: ['port', 'rail'] },
  { city: 'Seúl (Incheon)', country: 'Corea del Sur', region: 'Asia', lat: 37.5665, lng: 126.978, tags: ['port', 'air'] },
  { city: 'Daegu', country: 'Corea del Sur', region: 'Asia', lat: 35.8714, lng: 128.6014, tags: ['inland'] },
  { city: 'Ulsan', country: 'Corea del Sur', region: 'Asia', lat: 35.5384, lng: 129.3114, tags: ['port'] },
  { city: 'Tokio', country: 'Japón', region: 'Asia', lat: 35.6762, lng: 139.6503, tags: ['port', 'air'] },
  { city: 'Yokohama', country: 'Japón', region: 'Asia', lat: 35.4437, lng: 139.638, tags: ['port'] },
  { city: 'Osaka', country: 'Japón', region: 'Asia', lat: 34.6937, lng: 135.5023, tags: ['port', 'air'] },
  { city: 'Kobe', country: 'Japón', region: 'Asia', lat: 34.6901, lng: 135.1955, tags: ['port'] },
  { city: 'Nagoya', country: 'Japón', region: 'Asia', lat: 35.1815, lng: 136.9066, tags: ['port', 'air'] },
  { city: 'Fukuoka', country: 'Japón', region: 'Asia', lat: 33.5902, lng: 130.4017, tags: ['port', 'air'] },
  { city: 'Sapporo', country: 'Japón', region: 'Asia', lat: 43.0618, lng: 141.3545, tags: ['air', 'inland'] },
  { city: 'Kaohsiung', country: 'Taiwán', region: 'Asia', lat: 22.6273, lng: 120.3014, tags: ['port'] },
  { city: 'Taipéi', country: 'Taiwán', region: 'Asia', lat: 25.033, lng: 121.5654, tags: ['air', 'port'] },
  { city: 'Taichung', country: 'Taiwán', region: 'Asia', lat: 24.1477, lng: 120.6736, tags: ['port'] },
  { city: 'Singapur', country: 'Singapur', region: 'Asia', lat: 1.3521, lng: 103.8198, tags: ['port', 'air'] },
  { city: 'Port Klang (Kuala Lumpur)', country: 'Malasia', region: 'Asia', lat: 3.139, lng: 101.6869, tags: ['port', 'air'] },
  { city: 'Johor Bahru (Tanjung Pelepas)', country: 'Malasia', region: 'Asia', lat: 1.4927, lng: 103.7414, tags: ['port'] },
  { city: 'Penang', country: 'Malasia', region: 'Asia', lat: 5.4164, lng: 100.3327, tags: ['port', 'air'] },
  { city: 'Bangkok (Laem Chabang)', country: 'Tailandia', region: 'Asia', lat: 13.7563, lng: 100.5018, tags: ['port', 'air'] },
  { city: 'Chiang Mai', country: 'Tailandia', region: 'Asia', lat: 18.7883, lng: 98.9853, tags: ['inland'] },
  { city: 'Ho Chi Minh (Saigón)', country: 'Vietnam', region: 'Asia', lat: 10.8231, lng: 106.6297, tags: ['port', 'air'] },
  { city: 'Haiphong', country: 'Vietnam', region: 'Asia', lat: 20.8449, lng: 106.6881, tags: ['port', 'rail'] },
  { city: 'Hanói', country: 'Vietnam', region: 'Asia', lat: 21.0278, lng: 105.8342, tags: ['air', 'rail', 'inland'] },
  { city: 'Da Nang', country: 'Vietnam', region: 'Asia', lat: 16.0544, lng: 108.2022, tags: ['port'] },
  { city: 'Yakarta (Tanjung Priok)', country: 'Indonesia', region: 'Asia', lat: -6.2088, lng: 106.8456, tags: ['port', 'air'] },
  { city: 'Bandung', country: 'Indonesia', region: 'Asia', lat: -6.9175, lng: 107.6191, tags: ['inland'] },
  { city: 'Surabaya', country: 'Indonesia', region: 'Asia', lat: -7.2575, lng: 112.7521, tags: ['port'] },
  { city: 'Manila', country: 'Filipinas', region: 'Asia', lat: 14.5995, lng: 120.9842, tags: ['port', 'air'] },
  { city: 'Cebú', country: 'Filipinas', region: 'Asia', lat: 10.3157, lng: 123.8854, tags: ['port'] },
  { city: 'Bombay (Nhava Sheva)', country: 'India', region: 'Asia', lat: 19.076, lng: 72.8777, tags: ['port', 'air'] },
  { city: 'Mundra', country: 'India', region: 'Asia', lat: 22.8396, lng: 69.7241, tags: ['port', 'rail'] },
  { city: 'Pune', country: 'India', region: 'Asia', lat: 18.5204, lng: 73.8567, tags: ['inland'] },
  { city: 'Ahmedabad', country: 'India', region: 'Asia', lat: 23.0225, lng: 72.5714, tags: ['rail', 'inland'] },
  { city: 'Chennai', country: 'India', region: 'Asia', lat: 13.0827, lng: 80.2707, tags: ['port', 'air'] },
  { city: 'Delhi (NCR)', country: 'India', region: 'Asia', lat: 28.7041, lng: 77.1025, tags: ['air', 'rail', 'inland'] },
  { city: 'Bangalore', country: 'India', region: 'Asia', lat: 12.9716, lng: 77.5946, tags: ['air', 'inland'] },
  { city: 'Hyderabad', country: 'India', region: 'Asia', lat: 17.385, lng: 78.4867, tags: ['air', 'inland'] },
  { city: 'Calcuta (Kolkata)', country: 'India', region: 'Asia', lat: 22.5726, lng: 88.3639, tags: ['port', 'fluvial'] },
  { city: 'Colombo', country: 'Sri Lanka', region: 'Asia', lat: 6.9271, lng: 79.8612, tags: ['port', 'air'] },
  { city: 'Chittagong', country: 'Bangladés', region: 'Asia', lat: 22.3569, lng: 91.7832, tags: ['port'] },
  { city: 'Daca', country: 'Bangladés', region: 'Asia', lat: 23.8103, lng: 90.4125, tags: ['air', 'inland'] },
  { city: 'Karachi', country: 'Pakistán', region: 'Asia', lat: 24.8607, lng: 67.0011, tags: ['port'] },
  { city: 'Lahore', country: 'Pakistán', region: 'Asia', lat: 31.5204, lng: 74.3587, tags: ['inland'] },
  { city: 'Almaty', country: 'Kazajistán', region: 'Asia', lat: 43.222, lng: 76.8512, tags: ['rail', 'inland'] },
  { city: 'Dostyk / Alashankou', country: 'Kazajistán', region: 'Asia', lat: 45.2554, lng: 82.4842, tags: ['rail', 'inland'] },
  { city: 'Astana', country: 'Kazajistán', region: 'Asia', lat: 51.1694, lng: 71.4491, tags: ['rail', 'inland'] },
  { city: 'Taskent', country: 'Uzbekistán', region: 'Asia', lat: 41.2995, lng: 69.2401, tags: ['rail', 'inland'] },
  { city: 'Sídney', country: 'Australia', region: 'Asia', lat: -33.8688, lng: 151.2093, tags: ['port', 'air'] },
  { city: 'Melbourne', country: 'Australia', region: 'Asia', lat: -37.8136, lng: 144.9631, tags: ['port', 'air'] },
  { city: 'Brisbane', country: 'Australia', region: 'Asia', lat: -27.4698, lng: 153.0251, tags: ['port', 'air'] },
  { city: 'Perth (Fremantle)', country: 'Australia', region: 'Asia', lat: -31.9505, lng: 115.8605, tags: ['port', 'air'] },
  { city: 'Adelaida', country: 'Australia', region: 'Asia', lat: -34.9285, lng: 138.6007, tags: ['port'] },
  { city: 'Auckland', country: 'Nueva Zelanda', region: 'Asia', lat: -36.8485, lng: 174.7633, tags: ['port', 'air'] },
  { city: 'Tauranga', country: 'Nueva Zelanda', region: 'Asia', lat: -37.6878, lng: 176.1651, tags: ['port'] },

  // América del Norte y Latinoamérica (92)
  { city: 'Nueva York / Newark', country: 'EE. UU.', region: 'América', lat: 40.7128, lng: -74.006, tags: ['port', 'rail', 'air'] },
  { city: 'Baltimore', country: 'EE. UU.', region: 'América', lat: 39.2904, lng: -76.6122, tags: ['port', 'rail'] },
  { city: 'Norfolk (Virginia)', country: 'EE. UU.', region: 'América', lat: 36.8508, lng: -76.2859, tags: ['port', 'rail'] },
  { city: 'Savannah', country: 'EE. UU.', region: 'América', lat: 32.0809, lng: -81.0912, tags: ['port', 'rail'] },
  { city: 'Charleston', country: 'EE. UU.', region: 'América', lat: 32.7765, lng: -79.9311, tags: ['port', 'rail'] },
  { city: 'Jacksonville', country: 'EE. UU.', region: 'América', lat: 30.3322, lng: -81.6557, tags: ['port', 'rail'] },
  { city: 'Los Ángeles / Long Beach', country: 'EE. UU.', region: 'América', lat: 34.0522, lng: -118.2437, tags: ['port', 'rail', 'air'] },
  { city: 'Oakland / San Francisco', country: 'EE. UU.', region: 'América', lat: 37.8044, lng: -122.2712, tags: ['port', 'rail', 'air'] },
  { city: 'San Diego', country: 'EE. UU.', region: 'América', lat: 32.7157, lng: -117.1611, tags: ['port', 'inland'] },
  { city: 'Phoenix', country: 'EE. UU.', region: 'América', lat: 33.4484, lng: -112.074, tags: ['inland'] },
  { city: 'Houston', country: 'EE. UU.', region: 'América', lat: 29.7604, lng: -95.3698, tags: ['port', 'rail', 'air'] },
  { city: 'Nueva Orleans', country: 'EE. UU.', region: 'América', lat: 29.9511, lng: -90.0715, tags: ['port', 'fluvial', 'rail'] },
  { city: 'Memphis', country: 'EE. UU.', region: 'América', lat: 35.1495, lng: -90.049, tags: ['fluvial', 'rail', 'air'] },
  { city: 'San Luis (St. Louis)', country: 'EE. UU.', region: 'América', lat: 38.627, lng: -90.1994, tags: ['fluvial', 'rail'] },
  { city: 'Miami', country: 'EE. UU.', region: 'América', lat: 25.7617, lng: -80.1918, tags: ['port', 'air'] },
  { city: 'Chicago', country: 'EE. UU.', region: 'América', lat: 41.8781, lng: -87.6298, tags: ['rail', 'fluvial', 'air'] },
  { city: 'Dallas / Fort Worth', country: 'EE. UU.', region: 'América', lat: 32.7767, lng: -96.797, tags: ['rail', 'air', 'inland'] },
  { city: 'Laredo', country: 'EE. UU.', region: 'América', lat: 27.5306, lng: -99.4803, tags: ['rail', 'inland'] },
  { city: 'El Paso', country: 'EE. UU.', region: 'América', lat: 31.7619, lng: -106.485, tags: ['rail', 'inland'] },
  { city: 'Austin', country: 'EE. UU.', region: 'América', lat: 30.2672, lng: -97.7431, tags: ['inland'] },
  { city: 'Detroit', country: 'EE. UU.', region: 'América', lat: 42.3314, lng: -83.0458, tags: ['rail', 'inland'] },
  { city: 'Cleveland', country: 'EE. UU.', region: 'América', lat: 41.4993, lng: -81.6944, tags: ['rail', 'inland'] },
  { city: 'Indianápolis', country: 'EE. UU.', region: 'América', lat: 39.7684, lng: -86.1581, tags: ['air', 'rail', 'inland'] },
  { city: 'Louisville', country: 'EE. UU.', region: 'América', lat: 38.2527, lng: -85.7585, tags: ['air', 'inland'] },
  { city: 'Columbus', country: 'EE. UU.', region: 'América', lat: 39.9612, lng: -82.9988, tags: ['rail', 'inland'] },
  { city: 'Seattle / Tacoma', country: 'EE. UU.', region: 'América', lat: 47.6062, lng: -122.3321, tags: ['port', 'rail', 'air'] },
  { city: 'Portland', country: 'EE. UU.', region: 'América', lat: 45.5152, lng: -122.6784, tags: ['port', 'rail'] },
  { city: 'Salt Lake City', country: 'EE. UU.', region: 'América', lat: 40.7608, lng: -111.891, tags: ['rail', 'inland'] },
  { city: 'Charlotte', country: 'EE. UU.', region: 'América', lat: 35.2271, lng: -80.8431, tags: ['rail', 'inland'] },
  { city: 'Atlanta', country: 'EE. UU.', region: 'América', lat: 33.749, lng: -84.388, tags: ['rail', 'air', 'inland'] },
  { city: 'Denver', country: 'EE. UU.', region: 'América', lat: 39.7392, lng: -104.9903, tags: ['rail', 'inland'] },
  { city: 'Kansas City', country: 'EE. UU.', region: 'América', lat: 39.0997, lng: -94.5786, tags: ['rail', 'inland'] },
  { city: 'Mineápolis', country: 'EE. UU.', region: 'América', lat: 44.9778, lng: -93.265, tags: ['rail', 'inland'] },
  { city: 'Vancouver', country: 'Canadá', region: 'América', lat: 49.2827, lng: -123.1207, tags: ['port', 'rail', 'air'] },
  { city: 'Prince Rupert', country: 'Canadá', region: 'América', lat: 54.315, lng: -130.3208, tags: ['port', 'rail'] },
  { city: 'Calgary', country: 'Canadá', region: 'América', lat: 51.0447, lng: -114.0719, tags: ['rail', 'inland'] },
  { city: 'Edmonton', country: 'Canadá', region: 'América', lat: 53.5461, lng: -113.4938, tags: ['rail', 'inland'] },
  { city: 'Winnipeg', country: 'Canadá', region: 'América', lat: 49.8951, lng: -97.1384, tags: ['rail', 'inland'] },
  { city: 'Toronto', country: 'Canadá', region: 'América', lat: 43.6532, lng: -79.3832, tags: ['rail', 'air', 'inland'] },
  { city: 'Hamilton', country: 'Canadá', region: 'América', lat: 43.2557, lng: -79.8711, tags: ['inland'] },
  { city: 'Montreal', country: 'Canadá', region: 'América', lat: 45.5017, lng: -73.5673, tags: ['port', 'rail', 'air'] },
  { city: 'Halifax', country: 'Canadá', region: 'América', lat: 44.6488, lng: -63.5752, tags: ['port', 'rail'] },
  { city: 'Ciudad de México', country: 'México', region: 'América', lat: 19.4326, lng: -99.1332, tags: ['air', 'rail', 'inland'] },
  { city: 'Toluca', country: 'México', region: 'América', lat: 19.2826, lng: -99.6557, tags: ['inland'] },
  { city: 'Puebla', country: 'México', region: 'América', lat: 19.0414, lng: -98.2063, tags: ['inland'] },
  { city: 'Querétaro', country: 'México', region: 'América', lat: 20.5888, lng: -100.3899, tags: ['rail', 'inland'] },
  { city: 'San Luis Potosí', country: 'México', region: 'América', lat: 22.1565, lng: -100.9855, tags: ['rail', 'inland'] },
  { city: 'Monterrey', country: 'México', region: 'América', lat: 25.6866, lng: -100.3161, tags: ['rail', 'inland'] },
  { city: 'Guadalajara', country: 'México', region: 'América', lat: 20.6597, lng: -103.3496, tags: ['air', 'rail', 'inland'] },
  { city: 'Manzanillo', country: 'México', region: 'América', lat: 19.0522, lng: -104.3158, tags: ['port', 'rail'] },
  { city: 'Veracruz', country: 'México', region: 'América', lat: 19.1738, lng: -96.1342, tags: ['port', 'rail'] },
  { city: 'Lázaro Cárdenas', country: 'México', region: 'América', lat: 17.9585, lng: -102.2, tags: ['port', 'rail'] },
  { city: 'Tijuana', country: 'México', region: 'América', lat: 32.5149, lng: -117.0382, tags: ['inland'] },
  { city: 'Ciudad de Panamá', country: 'Panamá', region: 'América', lat: 8.9824, lng: -79.5199, tags: ['port', 'air', 'rail'] },
  { city: 'Colón', country: 'Panamá', region: 'América', lat: 9.3545, lng: -79.9001, tags: ['port', 'rail'] },
  { city: 'San José', country: 'Costa Rica', region: 'América', lat: 9.9281, lng: -84.0907, tags: ['air', 'inland'] },
  { city: 'Puerto Limón', country: 'Costa Rica', region: 'América', lat: 9.9913, lng: -83.0415, tags: ['port'] },
  { city: 'Bogotá', country: 'Colombia', region: 'América', lat: 4.711, lng: -74.0721, tags: ['air', 'inland'] },
  { city: 'Medellín', country: 'Colombia', region: 'América', lat: 6.2442, lng: -75.5812, tags: ['inland'] },
  { city: 'Cali', country: 'Colombia', region: 'América', lat: 3.4516, lng: -76.532, tags: ['inland'] },
  { city: 'Cartagena de Indias', country: 'Colombia', region: 'América', lat: 10.391, lng: -75.4794, tags: ['port'] },
  { city: 'Buenaventura', country: 'Colombia', region: 'América', lat: 3.8801, lng: -77.0312, tags: ['port'] },
  { city: 'Quito', country: 'Ecuador', region: 'América', lat: -0.1807, lng: -78.4678, tags: ['air', 'inland'] },
  { city: 'Guayaquil', country: 'Ecuador', region: 'América', lat: -2.1709, lng: -79.9224, tags: ['port'] },
  { city: 'Lima / Callao', country: 'Perú', region: 'América', lat: -12.0464, lng: -77.0428, tags: ['port', 'air'] },
  { city: 'Chancay', country: 'Perú', region: 'América', lat: -11.5625, lng: -77.2708, tags: ['port'] },
  { city: 'Arequipa', country: 'Perú', region: 'América', lat: -16.409, lng: -71.5375, tags: ['inland'] },
  { city: 'Santiago de Chile', country: 'Chile', region: 'América', lat: -33.4489, lng: -70.6693, tags: ['air', 'inland'] },
  { city: 'Valparaíso / San Antonio', country: 'Chile', region: 'América', lat: -33.0472, lng: -71.6127, tags: ['port'] },
  { city: 'Concepción / Talcahuano', country: 'Chile', region: 'América', lat: -36.8201, lng: -73.0444, tags: ['port'] },
  { city: 'São Paulo', country: 'Brasil', region: 'América', lat: -23.5505, lng: -46.6333, tags: ['air', 'inland'] },
  { city: 'Santos', country: 'Brasil', region: 'América', lat: -23.9608, lng: -46.3336, tags: ['port'] },
  { city: 'Campinas', country: 'Brasil', region: 'América', lat: -22.9099, lng: -47.0626, tags: ['air', 'inland'] },
  { city: 'Río de Janeiro', country: 'Brasil', region: 'América', lat: -22.9068, lng: -43.1729, tags: ['port', 'air'] },
  { city: 'Belo Horizonte', country: 'Brasil', region: 'América', lat: -19.9167, lng: -43.9345, tags: ['inland'] },
  { city: 'Curitiba', country: 'Brasil', region: 'América', lat: -25.4284, lng: -49.2733, tags: ['inland'] },
  { city: 'Paranaguá', country: 'Brasil', region: 'América', lat: -25.5163, lng: -48.5225, tags: ['port'] },
  { city: 'Porto Alegre', country: 'Brasil', region: 'América', lat: -30.0346, lng: -51.2177, tags: ['port'] },
  { city: 'Manaos', country: 'Brasil', region: 'América', lat: -3.119, lng: -60.0217, tags: ['fluvial', 'air'] },
  { city: 'Belém', country: 'Brasil', region: 'América', lat: -1.4558, lng: -48.4902, tags: ['port', 'fluvial'] },
  { city: 'Asunción', country: 'Paraguay', region: 'América', lat: -25.2637, lng: -57.5759, tags: ['fluvial', 'inland'] },
  { city: 'Montevideo', country: 'Uruguay', region: 'América', lat: -34.9011, lng: -56.1645, tags: ['port', 'fluvial'] },
  { city: 'Buenos Aires', country: 'Argentina', region: 'América', lat: -34.6037, lng: -58.3816, tags: ['port', 'fluvial', 'air'] },
  { city: 'Córdoba', country: 'Argentina', region: 'América', lat: -31.4201, lng: -64.1888, tags: ['inland'] },
  { city: 'Rosario', country: 'Argentina', region: 'América', lat: -32.9442, lng: -60.6505, tags: ['fluvial', 'port'] },
  { city: 'Mendoza', country: 'Argentina', region: 'América', lat: -32.8895, lng: -68.8458, tags: ['inland'] },
];

export const WORLD_CITIES_CATALOG: CitySeed[] = WORLD_CITIES_RAW;
export const WORLD_LOCATIONS_COUNT = WORLD_CITIES_RAW.length;

const ORIGIN_ZONE_LABELS = [
  'Polígono Industrial de',
  'Zona Productiva de',
  'Fábrica / Almacén en',
  'Parque Empresarial de',
  'Área Logística de',
];

const DEST_ZONE_LABELS = [
  'Almacén Cliente en',
  'Zona Comercial de',
  'Centro Receptor de',
  'Polígono Destino en',
  'Plataforma Urbana de',
];

export function createZoneHubFromCitySeed(
  seed: CitySeed,
  role: 'origin' | 'destination',
  nonce: number,
  jitter = true
): Ra2Hub {
  const prefixPool = role === 'origin' ? ORIGIN_ZONE_LABELS : DEST_ZONE_LABELS;
  const prefix = prefixPool[Math.floor(Math.random() * prefixPool.length)];
  const latJitter = jitter ? (Math.random() - 0.5) * 0.03 : 0;
  const lngJitter = jitter ? (Math.random() - 0.5) * 0.03 : 0;
  const cleanCitySlug = seed.city.toLowerCase().replace(/[^a-z0-9]/g, '');

  return {
    id: `spawn_${role}_${nonce}_${cleanCitySlug}`,
    code: seed.city.slice(0, 3).toUpperCase(),
    name: `${prefix} ${seed.city} (${seed.country})`,
    city: `${seed.city}`,
    country: seed.country,
    region: seed.region,
    kind: 'logistics_hub',
    kindLabel:
      role === 'origin'
        ? 'Punto de Recogida (Fábrica / Zona)'
        : 'Punto de Entrega (Cliente / Zona)',
    location: {
      lat: Math.round((seed.lat + latJitter) * 10000) / 10000,
      lng: Math.round((seed.lng + lngJitter) * 10000) / 10000,
    },
    supportedModes: ['road'],
    strategicRole:
      role === 'origin'
        ? `Zona de recogida en ${seed.city}, ${seed.country}. Sin acceso directo a barco, avión o tren: debes salir primero en camión hasta una terminal.`
        : `Zona de entrega final en ${seed.city}, ${seed.country}. Requiere última milla por carretera desde el nodo de llegada.`,
  };
}

export const WORLD_GAME_CITIES: Ra2Hub[] = [];

interface ProductSeed {
  product: string;
  cargoType: CargoType;
  clientPrefix: string;
}

interface PackagingSeed {
  loadUnit: LabLoadUnit;
  label: string;
  weightMin: number;
  weightMax: number;
  volMin: number;
  volMax: number;
  urgencyMultiplier: number;
}

// 42 Distinct Cargo Goods across all Freight Verticals (general, perishable, refrigerated, pharma, hazmat, heavy_bulk, liquid_bulk, oversized, automotive, high_value)
const PRODUCT_SEEDS: ProductSeed[] = [
  { product: 'Electrónica de consumo y microchips', cargoType: 'high_value', clientPrefix: 'TechFlow' },
  { product: 'Semiconductores y servidores de centro de datos', cargoType: 'high_value', clientPrefix: 'CloudCore' },
  { product: 'Equipos médicos de diagnóstico por imagen', cargoType: 'high_value', clientPrefix: 'MedEquip' },
  { product: 'Óptica industrial e instrumental de precisión', cargoType: 'high_value', clientPrefix: 'OptikLab' },
  { product: 'Repuestos urgentes de línea automotriz (JIT)', cargoType: 'high_value', clientPrefix: 'AutoParts' },
  { product: 'Vacunas y biotecnología certificada GDP (+2/+8 °C)', cargoType: 'pharma', clientPrefix: 'BioLab' },
  { product: 'Reactivos biomédicos e insulina termosensible (+2/+8 °C)', cargoType: 'pharma', clientPrefix: 'PharmaCold' },
  { product: 'Frutos rojos, cereza y hortaliza fresca (+4 °C)', cargoType: 'perishable', clientPrefix: 'AgroExport' },
  { product: 'Flor cortada y planta viva climatizada (+6 °C)', cargoType: 'perishable', clientPrefix: 'FloraTrade' },
  { product: 'Aguacate, cítricos y fruta tropical en tránsito controlado', cargoType: 'perishable', clientPrefix: 'FreshHarvest' },
  { product: 'Pescado y marisco congelado (-18 °C)', cargoType: 'refrigerated', clientPrefix: 'MarFrozen' },
  { product: 'Carne fresca en canal y lácteos refrigerados (+2 °C)', cargoType: 'refrigerated', clientPrefix: 'FreshMeat' },
  { product: 'Helados y platos ultracongelados (-22 °C)', cargoType: 'refrigerated', clientPrefix: 'CryoFood' },
  { product: 'Baterías de litio UN3480 (Clase 9 ADR/IMDG)', cargoType: 'hazmat', clientPrefix: 'VoltMobility' },
  { product: 'Reactivos químicos industriales (ADR/IMDG)', cargoType: 'hazmat', clientPrefix: 'ChemEurope' },
  { product: 'Pinturas, disolventes y resinas inflamables (Clase 3)', cargoType: 'hazmat', clientPrefix: 'CoatingsPro' },
  { product: 'Aerosoles y gases industriales a presión (Clase 2)', cargoType: 'hazmat', clientPrefix: 'GasTech' },
  { product: 'Trigo, maíz y soja a granel sólido en bodega', cargoType: 'heavy_bulk', clientPrefix: 'GrainHarbor' },
  { product: 'Clinker, cemento y áridos minerales a granel', cargoType: 'heavy_bulk', clientPrefix: 'CementosSur' },
  { product: 'Fertilizante granulado NPK y potasa a granel', cargoType: 'heavy_bulk', clientPrefix: 'AgroMin' },
  { product: 'Bobinas de acero y perfiles laminados industriales', cargoType: 'heavy_bulk', clientPrefix: 'MetalWorks' },
  { product: 'Azulejos, cerámica y material de obra paletizado', cargoType: 'heavy_bulk', clientPrefix: 'Cerámicas' },
  { product: 'Papel industrial en bobinas y celulosa compactada', cargoType: 'heavy_bulk', clientPrefix: 'PapeleraSur' },
  { product: 'Aceite de oliva a granel en cisterna/flexitank alimentario', cargoType: 'liquid_bulk', clientPrefix: 'OleoTank' },
  { product: 'Vino y zumos concentrados a granel en ISO-Tank', cargoType: 'liquid_bulk', clientPrefix: 'VinoCisterna' },
  { product: 'Polímeros líquidos y lubricantes industriales en ISO-Tank', cargoType: 'liquid_bulk', clientPrefix: 'FluidChem' },
  { product: 'Palas eólicas, turbinas y maquinaria OOG sobredimensionada', cargoType: 'oversized', clientPrefix: 'WindHeavy' },
  { product: 'Calderería industrial y transformadores de potencia OOG', cargoType: 'oversized', clientPrefix: 'PowerProject' },
  { product: 'Excavadoras, grúas y maquinaria pesada fuera de gálibo', cargoType: 'oversized', clientPrefix: 'HeavyLift' },
  { product: 'Lote de vehículos eléctricos terminados (carga rodada)', cargoType: 'automotive', clientPrefix: 'EuroAuto' },
  { product: 'Furgonetas comerciales y cabezas tractoras nuevas', cargoType: 'automotive', clientPrefix: 'FleetMotors' },
  { product: 'Tractores agrícolas y cosechadoras sobre ruedas', cargoType: 'automotive', clientPrefix: 'AgroMach' },
  { product: 'Moda y confección textil en cajas', cargoType: 'general', clientPrefix: 'TextilGlobal' },
  { product: 'Muebles desmontados y menaje hogar', cargoType: 'general', clientPrefix: 'HomeDesign' },
  { product: 'Conservas gourmet y bebidas embotelladas paletizadas', cargoType: 'general', clientPrefix: 'IberiaFood' },
  { product: 'Paquetería e-commerce multi-referencia', cargoType: 'general', clientPrefix: 'ParcelNet' },
  { product: 'Componentes plásticos y envases industriales', cargoType: 'general', clientPrefix: 'PackPoly' },
  { product: 'Café tostado, cacao y frutos secos en sacos', cargoType: 'general', clientPrefix: 'RoastTrade' },
  { product: 'Calzado deportivo y equipamiento retail', cargoType: 'general', clientPrefix: 'SportLine' },
  { product: 'Electrodomésticos de gama blanca', cargoType: 'general', clientPrefix: 'DomoAppliance' },
];

const PACKAGING_SEEDS: PackagingSeed[] = [
  {
    loadUnit: 'FCL_40',
    label: "1 × Contenedor 40' Completo (FCL)",
    weightMin: 16000,
    weightMax: 24500,
    volMin: 48,
    volMax: 66,
    urgencyMultiplier: 1.0,
  },
  {
    loadUnit: 'FCL_20',
    label: "1 × Contenedor 20' Pesado (FCL)",
    weightMin: 14000,
    weightMax: 21500,
    volMin: 22,
    volMax: 31,
    urgencyMultiplier: 1.0,
  },
  {
    loadUnit: 'LCL',
    label: 'Grupaje Marítimo/Rail en palés (LCL)',
    weightMin: 1200,
    weightMax: 5800,
    volMin: 4,
    volMax: 16,
    urgencyMultiplier: 1.15,
  },
  {
    loadUnit: 'FTL',
    label: 'Camión Completo Dedicado (FTL)',
    weightMin: 15000,
    weightMax: 23500,
    volMin: 55,
    volMax: 80,
    urgencyMultiplier: 0.8,
  },
  {
    loadUnit: 'LTL',
    label: 'Carga Parcial / Palés Grupaje (LTL)',
    weightMin: 800,
    weightMax: 4500,
    volMin: 3,
    volMax: 14,
    urgencyMultiplier: 0.9,
  },
  {
    loadUnit: 'REEFER_40',
    label: "Contenedor Frigorífico 40' Activo (Reefer)",
    weightMin: 14000,
    weightMax: 22000,
    volMin: 40,
    volMax: 58,
    urgencyMultiplier: 0.85,
  },
  {
    loadUnit: 'DRY_BULK',
    label: 'Granel Sólido en Bodega / Tolva / Bañera',
    weightMin: 22000,
    weightMax: 28000,
    volMin: 30,
    volMax: 52,
    urgencyMultiplier: 1.05,
  },
  {
    loadUnit: 'LIQUID_BULK',
    label: 'Granel Líquido en Cisterna / ISO-Tank',
    weightMin: 18000,
    weightMax: 24500,
    volMin: 21,
    volMax: 26,
    urgencyMultiplier: 1.0,
  },
  {
    loadUnit: 'BREAKBULK',
    label: 'Carga General Breakbulk / Proyecto OOG',
    weightMin: 18000,
    weightMax: 36000,
    volMin: 42,
    volMax: 95,
    urgencyMultiplier: 1.1,
  },
  {
    loadUnit: 'RORO',
    label: 'Carga Rodada Ro-Ro / Rampa de Buque',
    weightMin: 12000,
    weightMax: 24000,
    volMin: 45,
    volMax: 85,
    urgencyMultiplier: 0.85,
  },
  {
    loadUnit: 'AIR_ULD',
    label: 'Paquetería Urgente / Contenedor Aéreo (ULD)',
    weightMin: 250,
    weightMax: 2400,
    volMin: 1.5,
    volMax: 11,
    urgencyMultiplier: 0.25,
  },
];

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickOne<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)];
}

function haversineSimple(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s)));
}

export interface ProceduralSpawnResult {
  mission: Ra2Mission;
  originHub: Ra2Hub;
  destinationHub: Ra2Hub;
  distanceKm: number;
  idealModeSummary: string;
}

type CorridorArchetype =
  | 'rail_continental'
  | 'rail_eurasian'
  | 'fluvial_intermodal'
  | 'short_sea_multimodal'
  | 'air_urgent'
  | 'ocean_deepsea';

const ARCHETYPE_WEIGHTS: Array<{ archetype: CorridorArchetype; weight: number }> = [
  { archetype: 'rail_continental', weight: 28 },
  { archetype: 'fluvial_intermodal', weight: 16 },
  { archetype: 'short_sea_multimodal', weight: 15 },
  { archetype: 'air_urgent', weight: 13 },
  { archetype: 'rail_eurasian', weight: 8 },
  { archetype: 'ocean_deepsea', weight: 20 },
];

function pickWeightedArchetype(): CorridorArchetype {
  const total = ARCHETYPE_WEIGHTS.reduce((s, a) => s + a.weight, 0);
  let r = Math.random() * total;
  for (const item of ARCHETYPE_WEIGHTS) {
    r -= item.weight;
    if (r <= 0) return item.archetype;
  }
  return 'rail_continental';
}

const FLUVIAL_BASIN_ANCHORS: Array<{
  basinName: string;
  cities: string[];
}> = [
  {
    basinName: 'Eje Fluvial del Rin',
    cities: ['Róterdam', 'Amberes', 'Duisburgo', 'Colonia', 'Mannheim', 'Estrasburgo', 'Basilea'],
  },
  {
    basinName: 'Eje Fluvial del Danubio',
    cities: ['Viena', 'Linz', 'Bratislava', 'Budapest', 'Belgrado', 'Constanza'],
  },
  {
    basinName: 'Eje Fluvial del Sena',
    cities: ['El Havre', 'Ruán', 'París'],
  },
  {
    basinName: 'Eje Fluvial del Yangtsé',
    cities: ['Shanghái', 'Nankín (Nanjing)', 'Wuhan', 'Chongqing'],
  },
  {
    basinName: 'Cuenca Fluvial del Mississippi',
    cities: ['Nueva Orleans', 'Memphis', 'San Luis (St. Louis)', 'Chicago'],
  },
  {
    basinName: 'Hidrovía Paraná – Plata',
    cities: ['Buenos Aires', 'Rosario', 'Montevideo'],
  },
];

function findCityByName(name: string): CitySeed | undefined {
  return WORLD_CITIES_RAW.find((c) => c.city === name);
}

function pickPairForArchetype(archetype: CorridorArchetype): {
  orig: CitySeed;
  dest: CitySeed;
  dist: number;
  situationNote: string;
} {
  if (archetype === 'rail_continental') {
    // Pick continental rail hubs in Europe or North America (600 - 2400 km apart)
    const useNorthAmerica = Math.random() < 0.25;
    const pool = WORLD_CITIES_RAW.filter((c) => {
      if (useNorthAmerica) {
        return (
          (c.country === 'EE. UU.' || c.country === 'Canadá' || c.country === 'México') &&
          (c.tags?.includes('rail') || c.tags?.includes('inland'))
        );
      }
      return (
        c.region === 'UE' &&
        c.country !== 'Reino Unido' &&
        c.country !== 'Irlanda' &&
        (c.tags?.includes('rail') || c.tags?.includes('inland'))
      );
    });

    const railPreferred = pool.filter((c) => c.tags?.includes('rail'));
    const basePool = railPreferred.length >= 8 ? railPreferred : pool;

    for (let i = 0; i < 60; i++) {
      const o = pickOne(basePool);
      const d = pickOne(pool);
      const dist = haversineSimple(o.lat, o.lng, d.lat, d.lng);
      if (o.city !== d.city && o.country !== d.country && dist >= 650 && dist <= 2350) {
        return {
          orig: o,
          dest: d,
          dist,
          situationNote:
            'Corredor terrestre interior de media-larga distancia con tarifas de carburante elevadas y exigencia de entrega regular sin disparar costes.',
        };
      }
    }
  }

  if (archetype === 'rail_eurasian') {
    const chinaRailCities = ['Yiwu', 'Xi’an', 'Chongqing', 'Zhengzhou', 'Chengdu', 'Hefei', 'Wuhan']
      .map(findCityByName)
      .filter((x): x is CitySeed => Boolean(x));
    const euRailCities = ['Madrid', 'Zaragoza', 'Duisburgo', 'Lodz', 'Varsovia', 'Hamburgo', 'Praga', 'Milán', 'Lyon', 'Róterdam']
      .map(findCityByName)
      .filter((x): x is CitySeed => Boolean(x));

    const origIsChina = Math.random() < 0.72;
    const o = origIsChina ? pickOne(chinaRailCities) : pickOne(euRailCities);
    const d = origIsChina ? pickOne(euRailCities) : pickOne(chinaRailCities);
    return {
      orig: o,
      dest: d,
      dist: haversineSimple(o.lat, o.lng, d.lat, d.lng),
      situationNote:
        'El cliente necesita equilibrar plazo y presupuesto entre Asia Interior y Europa: el barco tarda más pero es barato y el avión se dispara de precio.',
    };
  }

  if (archetype === 'fluvial_intermodal') {
    const basin = pickOne(FLUVIAL_BASIN_ANCHORS);
    const basinSeeds = basin.cities
      .map(findCityByName)
      .filter((x): x is CitySeed => Boolean(x));
    if (basinSeeds.length >= 2) {
      for (let i = 0; i < 20; i++) {
        const o = pickOne(basinSeeds);
        const d = pickOne(basinSeeds);
        const dist = haversineSimple(o.lat, o.lng, d.lat, d.lng);
        if (o.city !== d.city && dist >= 160) {
          return {
            orig: o,
            dest: d,
            dist,
            situationNote: `Operación sobre cuenca hidrográfica interior (${basin.basinName}) con presupuesto muy ajustado.`,
          };
        }
      }
    }
  }

  if (archetype === 'short_sea_multimodal') {
    const euPorts = WORLD_CITIES_RAW.filter(
      (c) => (c.region === 'UE' || c.country === 'Marruecos' || c.country === 'Turquía') && c.tags?.includes('port')
    );
    const asiaPorts = WORLD_CITIES_RAW.filter((c) => c.region === 'Asia' && c.tags?.includes('port'));
    const useAsia = Math.random() < 0.25 && asiaPorts.length >= 4;
    const pool = useAsia ? asiaPorts : euPorts;
    for (let i = 0; i < 50; i++) {
      const o = pickOne(pool);
      const d = pickOne(pool);
      const dist = haversineSimple(o.lat, o.lng, d.lat, d.lng);
      if (o.city !== d.city && o.country !== d.country && dist >= 550 && dist <= 2300) {
        return {
          orig: o,
          dest: d,
          dist,
          situationNote:
            'Intercambio regional entre zonas portuarias o industriales separadas por mar o corredores congestionados.',
        };
      }
    }
  }

  if (archetype === 'air_urgent') {
    const airCities = WORLD_CITIES_RAW.filter((c) => c.tags?.includes('air') || c.tags?.includes('inland'));
    for (let i = 0; i < 50; i++) {
      const o = pickOne(airCities);
      const d = pickOne(airCities);
      const dist = haversineSimple(o.lat, o.lng, d.lat, d.lng);
      if (o.city !== d.city && dist >= 1800) {
        return {
          orig: o,
          dest: d,
          dist,
          situationNote:
            'Pedido crítico con penalización contractual grave si no llega en pocos días al almacén receptor.',
        };
      }
    }
  }

  // ocean_deepsea (or fallback)
  for (let i = 0; i < 60; i++) {
    const o = pickOne(WORLD_CITIES_RAW);
    const d = pickOne(WORLD_CITIES_RAW);
    const dist = haversineSimple(o.lat, o.lng, d.lat, d.lng);
    if (o.city !== d.city && o.region !== d.region && dist >= 3200) {
      return {
        orig: o,
        dest: d,
        dist,
        situationNote:
          'Expedición intercontinental estándar donde prima optimizar el coste logístico integral manteniendo la seguridad de la carga.',
      };
    }
  }

  const o = WORLD_CITIES_RAW[0];
  const d = WORLD_CITIES_RAW[35];
  return {
    orig: o,
    dest: d,
    dist: haversineSimple(o.lat, o.lng, d.lat, d.lng),
    situationNote: 'Operación comercial internacional puerta a puerta.',
  };
}

export function spawnProceduralGameMission(): ProceduralSpawnResult {
  const nonce = Date.now();
  const archetype = pickWeightedArchetype();
  const { orig: origSeed, dest: destSeed, dist, situationNote } = pickPairForArchetype(archetype);

  const originHub = createZoneHubFromCitySeed(origSeed, 'origin', nonce, true);
  const destinationHub = createZoneHubFromCitySeed(destSeed, 'destination', nonce, true);

  // Pick compatible product & packaging tailored to archetype so rail/fluvial/air/sea make physical & pricing sense
  let prod = pickOne(PRODUCT_SEEDS);
  let pkg = pickOne(PACKAGING_SEEDS);

  const pickCompatibleForArchetype = () => {
    for (let guard = 0; guard < 120; guard++) {
      const p = pickOne(PRODUCT_SEEDS);
      let pk = pickOne(PACKAGING_SEEDS);

      const isColdCargo = p.cargoType === 'refrigerated' || p.cargoType === 'pharma' || p.cargoType === 'perishable';

      if (p.cargoType === 'liquid_bulk') {
        if (archetype === 'air_urgent') continue;
        pk = PACKAGING_SEEDS.find((x) => x.loadUnit === 'LIQUID_BULK')!;
      } else if (p.cargoType === 'oversized') {
        if (archetype === 'air_urgent') continue;
        pk = PACKAGING_SEEDS.find((x) => x.loadUnit === 'BREAKBULK')!;
      } else if (p.cargoType === 'automotive') {
        if (archetype === 'air_urgent') continue;
        pk = PACKAGING_SEEDS.find((x) => x.loadUnit === 'RORO')!;
      } else if (archetype === 'air_urgent') {
        if (p.cargoType === 'hazmat' || p.cargoType === 'heavy_bulk') continue;
        pk = PACKAGING_SEEDS.find((x) => x.loadUnit === 'AIR_ULD')!;
      } else {
        if (pk.loadUnit === 'AIR_ULD') continue;
        if (pk.loadUnit === 'LIQUID_BULK' || pk.loadUnit === 'BREAKBULK' || pk.loadUnit === 'RORO') continue;
        if (pk.loadUnit === 'DRY_BULK' && p.cargoType !== 'heavy_bulk') continue;
        if (isColdCargo && (pk.loadUnit === 'LCL' || pk.loadUnit === 'LTL')) continue;
        if (!isColdCargo && pk.loadUnit === 'REEFER_40') continue;

        if (archetype === 'fluvial_intermodal' && (pk.loadUnit === 'FTL' || pk.loadUnit === 'LTL')) continue;
        if (archetype === 'rail_eurasian' && (pk.loadUnit === 'FTL' || pk.loadUnit === 'LTL' || pk.loadUnit === 'DRY_BULK')) continue;
        if (dist > 3600 && (pk.loadUnit === 'FTL' || pk.loadUnit === 'LTL')) continue;
      }

      prod = p;
      pkg = pk;
      return;
    }
  };
  pickCompatibleForArchetype();

  const weightKg = Math.round(randInt(pkg.weightMin, pkg.weightMax) / 50) * 50;
  const volumeM3 = randInt(pkg.volMin, pkg.volMax);

  const isIntercontinental = originHub.region !== destinationHub.region || dist > 3500;
  const isBothEu = originHub.region === 'UE' && destinationHub.region === 'UE';

  let expectedDays: number;
  let idealModeSummary: string;
  if (archetype === 'air_urgent' || pkg.loadUnit === 'AIR_ULD') {
    expectedDays = Math.max(3, Math.ceil(dist / 3600) + 2);
    idealModeSummary =
      'Camión desde la zona origen al aeropuerto + Puente aéreo carguero internacional + Camión de última milla hasta el cliente';
  } else if (archetype === 'fluvial_intermodal') {
    expectedDays = Math.max(4, Math.ceil(dist / 260) + 3);
    idealModeSummary =
      'Acarreo en camión hasta terminal fluvial del eje navegable + Barcaza portacontenedores por río (o combinación rail/fluvial) + Entrega final en camión';
  } else if (archetype === 'rail_eurasian') {
    expectedDays = Math.max(18, Math.ceil(dist / 520) + 6);
    idealModeSummary =
      'Camión a terminal ferroviaria + Tren bloque China–Europa Express (ej. Xi’an/Chongqing ↔ Małaszewicze ↔ Duisburgo/Madrid) + Camión final, mucho más rápido que el barco';
  } else if (archetype === 'rail_continental') {
    expectedDays = Math.max(4, Math.ceil(dist / 490) + 3);
    idealModeSummary =
      'Camión hasta terminal ferroviaria cercana + Corredor ferroviario intermodal de mercancías + Camión de última milla hasta la zona destino';
  } else if (archetype === 'short_sea_multimodal') {
    expectedDays = Math.max(5, Math.ceil((dist * 1.3) / 540) + 4);
    idealModeSummary =
      'Camión al puerto de embarque + Línea marítima Short Sea / Autopista del Mar + Camión de entrega final';
  } else if (isBothEu && dist < 2400 && (pkg.loadUnit === 'FTL' || pkg.loadUnit === 'LTL')) {
    expectedDays = Math.max(3, Math.ceil(dist / 520) + 2);
    idealModeSummary =
      'Camión hasta terminal de tren o puerto Short Sea + tramo principal ferroviario/marítimo + Camión de reparto final';
  } else {
    expectedDays = Math.max(12, Math.ceil((dist * 1.35) / 680) + 8);
    idealModeSummary =
      'Camión desde la fábrica origen al puerto/rail + Barco oceánico hasta puerto cercano al destino + Camión o Tren hasta el cliente final';
  }

  const maxDays = Math.max(
    3,
    Math.round(expectedDays * (archetype === 'air_urgent' ? 1.2 : archetype === 'rail_eurasian' ? 1.22 : 1.25))
  );
  const tonnes = Math.max(0.5, weightKg / 1000);
  const perKmFactor =
    pkg.loadUnit === 'AIR_ULD'
      ? 1.55
      : archetype === 'fluvial_intermodal'
        ? 0.21
        : archetype === 'rail_continental'
          ? 0.25
          : archetype === 'rail_eurasian'
            ? 0.22
            : pkg.loadUnit === 'REEFER_40'
              ? isIntercontinental
                ? 0.24
                : 0.44
              : pkg.loadUnit === 'LCL' || pkg.loadUnit === 'LTL'
                ? 0.28
                : isIntercontinental
                  ? 0.17
                  : 0.31;

  const rawBudget = 1200 + dist * Math.max(0.85, tonnes * 0.08) * perKmFactor * 3.9;
  const maxBudgetEur = Math.max(2100, Math.round(rawBudget / 100) * 100);

  const recommendedIncoterms: Ra2IncotermOption['code'][] =
    archetype === 'air_urgent'
      ? ['FCA', 'CPT', 'CIP', 'DAP', 'DDP']
      : archetype === 'rail_continental' || archetype === 'rail_eurasian'
        ? ['FCA', 'CPT', 'CIP', 'DAP', 'DPU']
        : pkg.loadUnit === 'DRY_BULK' || pkg.loadUnit === 'LIQUID_BULK' || pkg.loadUnit === 'BREAKBULK'
          ? ['FAS', 'FOB', 'CFR', 'CIF', 'FCA']
          : isIntercontinental || archetype === 'short_sea_multimodal' || archetype === 'fluvial_intermodal'
            ? ['FOB', 'CFR', 'CIF', 'FCA', 'CIP', 'DAP']
            : ['DAP', 'DPU', 'FCA', 'CPT', 'EXW', 'DDP'];

  const difficulty: Ra2Mission['difficulty'] =
    dist > 6000 || prod.cargoType === 'hazmat' || prod.cargoType === 'oversized' || prod.cargoType === 'pharma' || archetype === 'rail_eurasian'
      ? 'Avanzado'
      : dist > 1600 || prod.cargoType === 'refrigerated' || prod.cargoType === 'perishable' || prod.cargoType === 'liquid_bulk' || archetype === 'fluvial_intermodal'
        ? 'Intermedio'
        : 'Básico';

  const recommendedLoadUnits: LabLoadUnit[] = (() => {
    if (pkg.loadUnit === 'AIR_ULD') return ['AIR_ULD'];
    if (pkg.loadUnit === 'DRY_BULK') return dist < 1800 ? ['DRY_BULK', 'FCL_20'] : ['DRY_BULK'];
    if (pkg.loadUnit === 'LIQUID_BULK') return dist < 1800 ? ['LIQUID_BULK', 'FCL_20'] : ['LIQUID_BULK'];
    if (pkg.loadUnit === 'BREAKBULK') return !isIntercontinental && dist < 2400 ? ['BREAKBULK', 'FTL'] : ['BREAKBULK'];
    if (pkg.loadUnit === 'RORO') return !isIntercontinental && dist < 2400 ? ['RORO', 'FTL'] : ['RORO'];
    if (pkg.loadUnit === 'REEFER_40') {
      return !isIntercontinental && dist < 2400 ? ['REEFER_40', 'FTL'] : ['REEFER_40'];
    }
    if (pkg.loadUnit === 'LCL' || pkg.loadUnit === 'LTL') {
      return !isIntercontinental && dist < 2400 ? ['LCL', 'LTL'] : ['LCL'];
    }
    if (pkg.loadUnit === 'FCL_20') {
      return !isIntercontinental && dist < 2400 ? ['FCL_20', 'FTL'] : ['FCL_20'];
    }
    if (pkg.loadUnit === 'FTL' || pkg.loadUnit === 'FCL_40') {
      return !isIntercontinental && dist < 2400 ? ['FCL_40', 'FTL'] : ['FCL_40'];
    }
    return [pkg.loadUnit];
  })();

  const urgencyNote = archetype === 'air_urgent' ? ' · Envío urgente' : '';

  const mission: Ra2Mission = {
    id: `spawn_${nonce}_${randInt(100, 999)}`,
    code: 'RETO ALEATORIO',
    title: `${originHub.name} → ${destinationHub.name}`,
    client: `${prod.clientPrefix} (${originHub.city})`,
    difficulty,
    originHubId: originHub.id,
    destinationHubId: destinationHub.id,
    cargoType: prod.cargoType,
    cargoLabel: `${weightKg.toLocaleString('es-ES')} kg · ${volumeM3} m³ — ${prod.product}${urgencyNote}`,
    weightKg,
    volumeM3,
    maxBudgetEur,
    maxDays,
    briefing: `Tu agencia Freight Forwarder recibe un encargo desde ${originHub.name} hasta ${destinationHub.name} para mover ${weightKg.toLocaleString('es-ES')} kg (${volumeM3} m³) de ${prod.product.toLowerCase()}. ${situationNote}`,
    keyChallenge: idealModeSummary,
    recommendedIncoterms,
    recommendedLoadUnits,
    recommendedOutsourcing: ['3pl_forwarder', '4pl_control_tower'],
    idealTemplates: [],
    isProcedural: true,
  };

  return {
    mission,
    originHub,
    destinationHub,
    distanceKm: dist,
    idealModeSummary,
  };
}

export function getRandomSpawnTicker(): {
  originText: string;
  destText: string;
  cargoText: string;
} {
  const o = pickOne(WORLD_CITIES_RAW);
  const d = pickOne(WORLD_CITIES_RAW);
  const p = pickOne(PRODUCT_SEEDS);
  const pk = pickOne(PACKAGING_SEEDS);
  const sampleKg = Math.round(randInt(pk.weightMin, pk.weightMax) / 50) * 50;
  return {
    originText: `${o.city}, ${o.country}`,
    destText: `${d.city}, ${d.country}`,
    cargoText: `${sampleKg.toLocaleString('es-ES')} kg · ${p.product}`,
  };
}
