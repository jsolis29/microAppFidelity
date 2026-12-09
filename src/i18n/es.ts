/**
 * Diccionario de la interfaz (español). Para añadir un idioma: crear `en.ts` con el mismo
 * tipo `Dictionary` y registrarlo en ./index.ts. Las páginas obtienen textos con t().
 */
export const es = {
  app: { name: "SelloClub", tagline: "Fidelización digital con tarjetas de sellos" },
  nav: {
    dashboard: "Inicio",
    programs: "Programas",
    customers: "Clientes",
    cards: "Tarjetas",
    scan: "Escanear",
    staff: "Equipo",
    reports: "Reportes",
    settings: "Configuración",
    activity: "Actividad",
    registrationQr: "QR de registro",
    businesses: "Negocios",
    users: "Usuarios",
    audit: "Auditoría",
    account: "Mi cuenta",
    logout: "Cerrar sesión",
  },
  common: {
    save: "Guardar",
    saving: "Guardando…",
    cancel: "Cancelar",
    confirm: "Confirmar",
    search: "Buscar",
    edit: "Editar",
    create: "Crear",
    back: "Volver",
    loading: "Cargando…",
    none: "—",
    previous: "Anterior",
    next: "Siguiente",
    all: "Todos",
  },
  enums: {
    businessStatus: { ACTIVE: "Activo", SUSPENDED: "Suspendido", ARCHIVED: "Archivado" },
    category: {
      CAFE: "Cafetería",
      RESTAURANT: "Restaurante",
      BARBERSHOP: "Barbería",
      BEAUTY_SALON: "Salón de belleza",
      ICE_CREAM: "Heladería",
      BAKERY: "Panadería",
      CAR_WASH: "Lavacarros",
      RETAIL: "Comercio",
      OTHER: "Otro",
    },
    role: { OWNER: "Propietario", MANAGER: "Administrador", EMPLOYEE: "Empleado", SUPER_ADMIN: "Super admin" },
    programStatus: { DRAFT: "Borrador", ACTIVE: "Activo", INACTIVE: "Inactivo", ARCHIVED: "Archivado" },
    cardStatus: { ACTIVE: "Activa", COMPLETED: "Completada", EXPIRED: "Vencida", REVOKED: "Revocada" },
    rewardStatus: { AVAILABLE: "Disponible", REDEEMED: "Canjeada", EXPIRED: "Vencida" },
    afterRedeem: { RESET_CYCLE: "Reiniciar la misma tarjeta", NEW_CARD: "Emitir una tarjeta nueva" },
    txType: { STAMP: "Sello", ADJUSTMENT: "Ajuste", CYCLE_RESET: "Reinicio de ciclo" },
    userStatus: { ACTIVE: "Activo", SUSPENDED: "Suspendido" },
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Dictionary = Widen<typeof es>;
