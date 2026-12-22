import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

/**
 * Seeds the equipment categories and the make/model metadata linked to them.
 *
 * @param ctx - Mutation context.
 * @param now - Timestamp for `updatedAt`.
 */
export async function seedEquipmentCatalogue(
  ctx: MutationCtx,
  now: number
): Promise<void> {
  // 0. Seed Categories
  const categories = [
    "Tractor",
    "Combine",
    "Sprayer",
    "Planter/Seeder",
    "Tillage Equipment",
    "Hay & Forage",
    "Utility Vehicle",
    "Telehandler",
    "Loader",
    "Construction",
    "Other",
  ];

  const categoryIds = new Map<string, Id<"equipmentCategories">>();

  for (const catName of categories) {
    const existing = await ctx.db
      .query("equipmentCategories")
      .withIndex("by_name", (q) => q.eq("name", catName))
      .first();

    if (!existing) {
      const id = await ctx.db.insert("equipmentCategories", {
        name: catName,
        isActive: true,
      });
      categoryIds.set(catName, id);
    } else {
      categoryIds.set(catName, existing._id);
    }
  }

  /**
   * Helper to get a category ID by name, throwing if not found.
   * @param name - The category name.
   * @returns The category ID.
   */
  const getCategoryId = (name: string): Id<"equipmentCategories"> => {
    const id = categoryIds.get(name);
    if (!id) {
      throw new Error(`Missing category "${name}" during seeding`);
    }
    return id;
  };

  // 1. Seed Equipment Metadata (Extensive list for Southern Africa)
  const metadataItems = [
    // Tractors
    {
      make: "John Deere",
      category: "Tractor",
      models: [
        "5075E",
        "6120M",
        "6155M",
        "6155R",
        "7R 330",
        "8R 410",
        "9R 640",
      ],
    },
    {
      make: "Case IH",
      category: "Tractor",
      models: ["JX95", "Farmall 110", "Puma 155", "Magnum 340", "Steiger 620"],
    },
    {
      make: "Massey Ferguson",
      category: "Tractor",
      models: ["MF 375", "MF 4708", "MF 6713", "MF 7720 S", "MF 8S.265"],
    },
    {
      make: "New Holland",
      category: "Tractor",
      models: ["TD5.90", "T6.140", "T7.270", "T8.435"],
    },
    {
      make: "Landini",
      category: "Tractor",
      models: ["Super 8860", "Landforce 125", "7-230"],
    },
    {
      make: "McCormick",
      category: "Tractor",
      models: ["B-Max 105", "G-Max 135", "X7.660"],
    },
    {
      make: "Kubota",
      category: "Tractor",
      models: ["L45", "M7172", "M108S"],
    },
    {
      make: "Valtra",
      category: "Tractor",
      models: ["A95", "T194", "S394"],
    },
    {
      make: "Fendt",
      category: "Tractor",
      models: ["724 Vario", "1050 Vario"],
    },
    {
      make: "Deutz-Fahr",
      category: "Tractor",
      models: ["Agrolux 90", "Agrotron 6165", "9340 TTV"],
    },
    {
      make: "Ford",
      category: "Tractor",
      models: ["4100", "6610", "TW-35"],
    },

    // Combines
    {
      make: "John Deere",
      category: "Combine",
      models: ["S770", "S780", "S790"],
    },
    {
      make: "Case IH",
      category: "Combine",
      models: ["Axial-Flow 7250", "Axial-Flow 8250", "Axial-Flow 9250"],
    },
    {
      make: "Claas",
      category: "Combine",
      models: ["Lexion 760", "Lexion 8800", "Tucano 580"],
    },
    {
      make: "New Holland",
      category: "Combine",
      models: ["CR7.90", "CR10.90"],
    },

    // Sprayers
    {
      make: "John Deere",
      category: "Sprayer",
      models: ["R4030", "R4038", "R4045"],
    },
    {
      make: "Case IH",
      category: "Sprayer",
      models: ["Patriot 3230", "Patriot 4430"],
    },
    {
      make: "Apache",
      category: "Sprayer",
      models: ["AS1020", "AS1220"],
    },
    {
      make: "Jacto",
      category: "Sprayer",
      models: ["Uniport 2530", "Uniport 3030"],
    },

    // Planters
    {
      make: "Equalizer",
      category: "Planter/Seeder",
      models: ["12000 Series", "24000 Series", "C-Series"],
    },
    {
      make: "John Deere",
      category: "Planter/Seeder",
      models: ["1755", "1775NT", "DB60"],
    },
    {
      make: "Case IH",
      category: "Planter/Seeder",
      models: ["Early Riser 1255", "Early Riser 2150"],
    },

    // Telehandlers / Loaders
    {
      make: "JCB",
      category: "Telehandler",
      models: ["531-70", "541-70", "560-80"],
    },
    {
      make: "Manitou",
      category: "Telehandler",
      models: ["MLT 737", "MLT 840"],
    },
    {
      make: "Bell",
      category: "Loader",
      models: ["220G Logger", "L1206E Loader"],
    },
  ];

  for (const item of metadataItems) {
    const categoryId = getCategoryId(item.category);

    // Try to find by make AND categoryId first
    let existing = await ctx.db
      .query("equipmentMetadata")
      .withIndex("by_make", (q) => q.eq("make", item.make))
      .filter((q) => q.eq(q.field("categoryId"), categoryId))
      .first();

    // If not found, try to find by make alone (legacy cleanup)
    if (!existing) {
      const byMake = await ctx.db
        .query("equipmentMetadata")
        .withIndex("by_make", (q) => q.eq("make", item.make))
        .collect();
      existing = byMake.find((m) => !m.categoryId) ?? null;
    }

    const metadataData = {
      make: item.make,
      models: item.models,
      categoryId,
      isActive: true,
      updatedAt: now,
    };

    if (!existing) {
      await ctx.db.insert("equipmentMetadata", metadataData);
    } else {
      await ctx.db.patch("equipmentMetadata", existing._id, {
        categoryId, // Ensure it's linked to the new category
        isActive: true, // Ensure it's active
        models: Array.from(new Set([...existing.models, ...item.models])),
        updatedAt: now,
      });
    }
  }
}
