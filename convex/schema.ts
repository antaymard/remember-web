import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  blocksValidator,
  emotionValidator,
  itemTypeValidator,
  linkKindValidator,
  locationValidator,
  newsKindValidator,
  weatherValidator,
} from "./model/validators";

export const flexibleDateTime = v.object({
  year: v.optional(v.number()),
  month: v.optional(v.number()),
  day: v.optional(v.number()),
  hour: v.optional(v.number()),
  min: v.optional(v.number()),
});

export const media = v.object({
  url: v.string(),
  type: v.union(v.literal("image")),
  upload_date: v.number(),
  shot_date: v.optional(v.number()),
  gps_coordinates: v.optional(v.any()),
  orientation: v.optional(v.any()),
  camera_model: v.optional(v.any()),
  original_dimensions: v.optional(v.any()),
});

export const status = v.union(
  v.literal("unfinished"),
  v.literal("completed"),
  v.literal("archived"),
);

// Champs de suivi de la migration vers la v2 (voir convex/v2/README.md).
const v2Fields = {
  // Dernière synchronisation depuis les champs du POC.
  migrated_at: v.optional(v.number()),
  // Première modification faite par la v2 : le POC ne peut plus écrire dessus.
  v2_edited_at: v.optional(v.number()),
};

export const shared_with_users = v.optional(v.array(v.id("users")));

const schema = defineSchema({
  ...authTables,
  // Your other tables...

  // Override the users table to add custom fields
  users: defineTable({
    // Existing fields from authTables
    name: v.optional(v.string()), // Not used
    image: v.optional(v.string()), // Not used
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),

    // Custom fields
    firstname: v.optional(v.string()),
    lastname: v.optional(v.string()),
    gender: v.optional(v.string()),
    medias: v.optional(v.array(media)),
    friends: v.optional(v.array(v.id("users"))),

    // v2
    avatar_media_id: v.optional(v.id("medias")),
    birth_date: v.optional(flexibleDateTime),
    ...v2Fields,
  })
    .index("email", ["email"])
    .index("phone", ["phone"]),

  moments: defineTable({
    title: v.string(),
    description: v.optional(v.string()),
    is_secret: v.optional(v.boolean()),
    medias: v.optional(v.array(media)), // Assuming MediaData is stored as JSON
    date_time_in: v.optional(flexibleDateTime),
    creator_id: v.id("users"), // Link to the user who created this moment
    present_persons: v.optional(v.array(v.id("persons"))),
    status: status,
    is_shared_with_present_persons: v.optional(v.boolean()),
    shared_with_users,
    updated_at: v.optional(v.number()), // Timestamp de la dernière modification

    // v2
    // Contenu du récit, dans l'ordre. Toutes les mises en page en dérivent.
    blocks: v.optional(blocksValidator),
    // Médias du récit, dans l'ordre des blocs. Le premier sert de couverture.
    media_ids: v.optional(v.array(v.id("medias"))),
    // Dérivés de date_time_in, pour trier et retrouver les anniversaires.
    happened_at: v.optional(v.number()),
    month_day: v.optional(v.string()), // "07-14"
    location: v.optional(locationValidator),
    emotion: v.optional(emotionValidator),
    weather: v.optional(weatherValidator),
    themes: v.optional(v.array(v.string())),
    share_with_present_at: v.optional(v.number()),
    search_text: v.optional(v.string()),
    ...v2Fields,
  })
    .index("by_creator", ["creator_id"])
    .index("by_creator_and_status", ["creator_id", "status"])
    .index("by_updated_at", ["updated_at"])
    .index("by_creator_happened", ["creator_id", "happened_at"])
    .index("by_month_day", ["month_day"]),

  persons: defineTable({
    firstname: v.string(),
    lastname: v.string(),
    type: v.union(v.literal("animal"), v.literal("human")),
    birth_date: v.optional(flexibleDateTime),
    death_date: v.optional(flexibleDateTime),
    first_met: v.optional(flexibleDateTime),
    last_seen: v.optional(flexibleDateTime),
    linked_user_id: v.optional(v.id("users")), // Link to the user who this person represents, if any
    creator_id: v.id("users"), // Link to the user who created this person entry
    gender: v.optional(v.string()),
    description: v.optional(v.string()),
    relation_type: v.optional(v.string()),
    relation_name: v.optional(v.string()),
    medias: v.optional(v.array(media)),
    status: status,
    is_shared_with_present_persons: v.optional(v.boolean()),
    shared_with_users,
    updated_at: v.optional(v.number()), // Timestamp de la dernière modification

    // v2
    media_ids: v.optional(v.array(v.id("medias"))),
    search_text: v.optional(v.string()),
    // Rattachement à un compte. Les partages automatiques ne remontent pas
    // avant cette date, sauf si share_all_moments est activé.
    linked_at: v.optional(v.number()),
    share_all_moments: v.optional(v.boolean()),
    ...v2Fields,
  })
    .index("by_creator", ["creator_id"])
    .index("by_creator_and_status", ["creator_id", "status"])
    .index("by_updated_at", ["updated_at"])
    .index("by_creator_and_linked_user", ["creator_id", "linked_user_id"])
    .index("by_linked_user", ["linked_user_id"]),

  places: defineTable({
    title: v.string(),
    description: v.optional(v.string()),
    creator_id: v.id("users"), // Link to the user who created this person entry
    medias: v.optional(v.array(media)),
    status: status,
    is_shared_with_present_persons: v.optional(v.boolean()),
    shared_with_users,
    updated_at: v.optional(v.number()), // Timestamp de la dernière modification

    // v2
    media_ids: v.optional(v.array(v.id("medias"))),
    search_text: v.optional(v.string()),
    location: v.optional(locationValidator),
    start_date: v.optional(flexibleDateTime),
    end_date: v.optional(flexibleDateTime),
    no_longer_exists: v.optional(v.boolean()),
    ...v2Fields,
  })
    .index("by_creator", ["creator_id"])
    .index("by_creator_and_status", ["creator_id", "status"])
    .index("by_updated_at", ["updated_at"]),

  things: defineTable({
    title: v.string(),
    description: v.optional(v.string()),
    creator_id: v.id("users"), // Link to the user who created this person entry
    medias: v.optional(v.array(media)),
    type: v.union(
      v.literal("physical"),
      v.literal("music"),
      v.literal("film"),
      v.literal("book"),
      v.literal("game"),
      v.literal("interest"),
      v.literal("personality"),
      v.literal("exhibition"),
    ),
    first_met: v.optional(flexibleDateTime),
    last_seen: v.optional(flexibleDateTime),
    status: status,
    is_shared_with_present_persons: v.optional(v.boolean()),
    shared_with_users,
    updated_at: v.optional(v.number()), // Timestamp de la dernière modification

    // v2
    media_ids: v.optional(v.array(v.id("medias"))),
    search_text: v.optional(v.string()),
    ...v2Fields,
  })
    .index("by_creator", ["creator_id"])
    .index("by_creator_and_status", ["creator_id", "status"])
    .index("by_updated_at", ["updated_at"]),

  // ---------------------------------------------------------------------
  // Tables v2
  // ---------------------------------------------------------------------

  // Un fichier dans R2. L'accès suit celui de la fiche à laquelle il est
  // attaché ; il n'est servi que par des liens signés de courte durée.
  medias: defineTable({
    owner_id: v.id("users"),
    kind: v.union(v.literal("image"), v.literal("video"), v.literal("audio")),
    status: v.union(v.literal("pending"), v.literal("ready")),
    key: v.optional(v.string()), // Clé R2
    external_url: v.optional(v.string()), // Média du POC hors de notre R2
    attached_type: v.optional(v.union(itemTypeValidator, v.literal("user"))),
    attached_id: v.optional(v.string()),
    mime_type: v.optional(v.string()),
    size: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    taken_at: v.optional(v.number()),
    gps: v.optional(v.object({ latitude: v.number(), longitude: v.number() })),
    camera_model: v.optional(v.string()),
    variants_ready: v.optional(v.boolean()),
  })
    .index("by_attached", ["attached_id"])
    .index("by_key", ["key"])
    .index("by_status", ["status"])
    .index("by_variants_ready", ["kind", "variants_ready"]),

  // Liens entre fiches : personnes présentes, lieu, objets, et liens libres.
  links: defineTable({
    owner_id: v.id("users"),
    kind: linkKindValidator,
    from_type: itemTypeValidator,
    from_id: v.string(),
    to_type: itemTypeValidator,
    to_id: v.string(),
    created_at: v.number(),
  })
    .index("by_from", ["from_id", "kind"])
    .index("by_to", ["to_id", "kind"]),

  // Qui, en plus du propriétaire, peut ouvrir un souvenir, un lieu, un objet.
  shares: defineTable({
    owner_id: v.id("users"),
    item_type: itemTypeValidator,
    item_id: v.string(),
    user_id: v.id("users"),
    // direct : choisi nommément. auto : déduit des personnes présentes.
    via: v.union(v.literal("direct"), v.literal("auto")),
    announced: v.boolean(), // La personne en a été prévenue.
  })
    .index("by_item_user", ["item_id", "user_id"])
    .index("by_user", ["user_id", "item_type"])
    .index("by_owner_user", ["owner_id", "user_id"]),

  comments: defineTable({
    moment_id: v.id("moments"),
    author_id: v.id("users"),
    text: v.string(),
    edited_at: v.optional(v.number()),
  }).index("by_moment", ["moment_id"]),

  // La part personnelle de chacun sur un souvenir.
  personal_notes: defineTable({
    moment_id: v.id("moments"),
    author_id: v.id("users"),
    text: v.string(),
    shared_with: v.array(v.id("users")),
    updated_at: v.number(),
  }).index("by_moment_author", ["moment_id", "author_id"]),

  // « Je m'y suis replongé »
  winks: defineTable({
    moment_id: v.id("moments"),
    user_id: v.id("users"),
    sent_to: v.array(v.id("users")),
  }).index("by_moment", ["moment_id"]),

  // Plusieurs récits d'un même moment.
  stories: defineTable({ created_by: v.id("users") }),
  story_members: defineTable({
    story_id: v.id("stories"),
    moment_id: v.id("moments"),
  })
    .index("by_story", ["story_id"])
    .index("by_moment", ["moment_id"]),

  // Contextes de vie. Sans person_id : ceux de l'utilisateur lui-même.
  life_contexts: defineTable({
    owner_id: v.id("users"),
    person_id: v.optional(v.id("persons")),
    kind: v.union(v.literal("period"), v.literal("milestone")),
    label: v.string(),
    start: flexibleDateTime,
    end: v.optional(flexibleDateTime),
    start_at: v.number(),
    end_at: v.optional(v.number()),
    is_private: v.boolean(),
  }).index("by_owner_person", ["owner_id", "person_id", "start_at"]),

  // Regroupements déduits que l'utilisateur a gardés ou séparés.
  collections: defineTable({
    owner_id: v.id("users"),
    title: v.optional(v.string()),
    moment_ids: v.array(v.id("moments")),
    status: v.union(v.literal("kept"), v.literal("dismissed")),
  }).index("by_owner", ["owner_id"]),

  news: defineTable({
    user_id: v.id("users"),
    kind: newsKindValidator,
    actor_id: v.optional(v.id("users")),
    moment_id: v.optional(v.id("moments")),
    other_moment_id: v.optional(v.id("moments")),
    person_id: v.optional(v.id("persons")),
    comment_id: v.optional(v.id("comments")),
    count: v.optional(v.number()),
    read: v.boolean(),
  })
    .index("by_user", ["user_id"])
    .index("by_user_read", ["user_id", "read"])
    .index("by_moment", ["moment_id"]),

  invitations: defineTable({
    inviter_id: v.id("users"),
    person_id: v.optional(v.id("persons")),
    token: v.string(),
    expires_at: v.number(),
    accepted_by: v.optional(v.id("users")),
  }).index("by_token", ["token"]),

  user_settings: defineTable({
    user_id: v.id("users"),
    notify_anniversaries: v.boolean(),
    notify_comments: v.boolean(),
    notify_winks: v.boolean(),
    share_with_present_by_default: v.boolean(),
    // Analyse automatique (thèmes, émotion) par une IA externe.
    ai_analysis: v.boolean(),
  }).index("by_user", ["user_id"]),

  push_subscriptions: defineTable({
    user_id: v.id("users"),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
  })
    .index("by_user", ["user_id"])
    .index("by_endpoint", ["endpoint"]),

  // Code des souvenirs masqués, et sessions où il a été saisi.
  masked_codes: defineTable({
    user_id: v.id("users"),
    hash: v.string(),
    salt: v.string(),
    failed_attempts: v.number(),
    locked_until: v.optional(v.number()),
  }).index("by_user", ["user_id"]),
  masked_unlocks: defineTable({
    user_id: v.id("users"),
    session_id: v.string(),
    expires_at: v.number(),
  })
    .index("by_session", ["session_id"])
    .index("by_user", ["user_id"]),
});

export default schema;
