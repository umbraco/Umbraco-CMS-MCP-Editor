/**
 * Property Value Presets (Umbraco-CMS-MCP-Editor#303)
 *
 * When the backoffice creates a new document, element or block, it fills in
 * every property the editor left unset from that property's data type
 * configuration — a "property value preset". Umbraco computes these only in
 * the backoffice's client-side TypeScript, never server-side
 * (umbraco/Umbraco-CMS#17099), so an API-level caller like Editor MCP gets
 * none of them: a Slider left out of a new block stays unset instead of
 * starting at its configured initial value.
 *
 * This mirrors the six presets Umbraco 19 core registers (`propertyValuePreset`
 * extensions in `src/Umbraco.Web.UI.Client`, checked against 19.0.0-rc1/rc3).
 * Umbraco 19 changed two of them from 17/18: the Slider no longer has an
 * `enableRange` toggle (a range is the separate `Umbraco.Slider.Range` editor),
 * and Integer/Decimal read their bounds from a `validationRange` object instead
 * of `min`/`max` config entries.
 *
 * | Editor alias             | Backoffice source                                                         |
 * |--------------------------|---------------------------------------------------------------------------|
 * | `Umbraco.Slider`         | property-editors/slider/slider-property-value-preset.ts                   |
 * | `Umbraco.Slider.Range`   | property-editors/slider/range-slider-property-value-preset.ts             |
 * | `Umbraco.Integer`        | property-editors/number/integer-property-value-preset.ts                  |
 * | `Umbraco.Decimal`        | property-editors/number/decimal-property-value-preset.ts                  |
 * | `Umbraco.TrueFalse`      | property-editors/toggle/true-false-property-value-preset.ts               |
 * | `Umbraco.MarkdownEditor` | markdown-editor/property-editors/markdown-editor/markdown-editor-property-value-preset.ts |
 *
 * Like the backoffice (`property-value-preset-builder.controller.ts`), a
 * preset only runs for a property with no value at all — here, a property the
 * caller left out. A value the caller supplied, including `0`, `false` or
 * `null`, is never touched. Presets registered by packages live in TypeScript
 * Editor MCP can't see, so an editor without a rule below stays unset.
 */

import { chainCms } from "../../cms-chain.js";

export type DataTypeConfig = ReadonlyArray<{ alias: string; value?: unknown }>;

/** Returns the preset value, or `undefined` to leave the property unset. */
type PresetRule = (config: DataTypeConfig) => unknown;

const configValue = (config: DataTypeConfig, alias: string): unknown => config.find((x) => x.alias === alias)?.value;

/** `initVal1`/`initVal2`, coerced to 0 when unset or not numeric (slider-property-value-preset.ts). */
const initialValues = (config: DataTypeConfig) => ({
  low: Number(configValue(config, "initVal1")) || 0,
  high: Number(configValue(config, "initVal2")) || 0,
});

/** slider-property-value-preset.ts — a single-value slider holds `initVal1` at both ends. */
const sliderPreset: PresetRule = (config) => {
  const { low } = initialValues(config);
  return { from: low, to: low };
};

/** range-slider-property-value-preset.ts — `initVal1` to `initVal2`. */
const rangeSliderPreset: PresetRule = (config) => {
  const { low, high } = initialValues(config);
  return { from: low, to: high };
};

/** resolve-number-preset-value.function.ts's parseBound. */
function parseBound(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * resolve-number-preset-value.function.ts — `validationRange.min` when above
 * zero, else `validationRange.max` when below zero, else unset.
 */
function resolveNumberPresetValue(config: DataTypeConfig): number | undefined {
  const range = configValue(config, "validationRange") as { min?: unknown; max?: unknown } | null | undefined;
  const min = parseBound(range?.min);
  if (min !== undefined && min > 0) return min;
  const max = parseBound(range?.max);
  if (max !== undefined && max < 0) return max;
  return undefined;
}

const integerPreset: PresetRule = (config) => {
  const value = resolveNumberPresetValue(config);
  return value === undefined ? undefined : Math.round(value);
};

const decimalPreset: PresetRule = (config) => resolveNumberPresetValue(config);

const trueFalsePreset: PresetRule = (config) => configValue(config, "default") ?? false;

const markdownPreset: PresetRule = (config) => configValue(config, "defaultValue");

/** Keyed by property editor (schema) alias, the same key the backoffice matches presets on. */
export const PROPERTY_VALUE_PRESETS: Readonly<Record<string, PresetRule>> = {
  "Umbraco.Slider": sliderPreset,
  "Umbraco.Slider.Range": rangeSliderPreset,
  "Umbraco.Integer": integerPreset,
  "Umbraco.Decimal": decimalPreset,
  "Umbraco.TrueFalse": trueFalsePreset,
  "Umbraco.MarkdownEditor": markdownPreset,
};

/** The preset for one property editor, or `undefined` when it has none (or the rule leaves it unset). */
export function presetValueFor(editorAlias: string, config: DataTypeConfig): unknown {
  const rule = PROPERTY_VALUE_PRESETS[editorAlias];
  return rule ? rule(config) : undefined;
}

/** A property on an element/document type, as `get-document-type-by-id` describes it. */
export interface PresetPropertyDefinition {
  alias?: string | null;
  dataType?: { id?: string | null } | null;
  variesByCulture?: boolean | null;
}

export interface PresetValue {
  alias: string;
  value: unknown;
  editorAlias: string;
}

export interface PresetOptions {
  /**
   * The culture the values are being created in, or `null` when none is
   * known. With `null`, culture-variant properties get no preset: the
   * backoffice only presets a variant property for a specific culture, and
   * Umbraco rejects a `culture: null` value on one.
   */
  culture: string | null;
}

/**
 * Preset values for every property in `properties` whose alias isn't in
 * `suppliedAliases`. Fetches the data type configuration for those
 * properties in one `get-data-type-batch` call (the lightweight
 * `get-data-types-by-id-array` item shape has no config `values`); makes no
 * call at all when nothing was left out.
 *
 * Presets are a convenience, never a reason to fail the create they ride on:
 * if the configuration can't be read (permissions, a transient CMS error) this
 * returns no presets, and the caller's own values are sent exactly as before.
 */
export async function fetchPresetValues(
  properties: ReadonlyArray<PresetPropertyDefinition>,
  suppliedAliases: ReadonlySet<string>,
  { culture }: PresetOptions,
): Promise<PresetValue[]> {
  const omitted = properties.filter(
    (p): p is { alias: string; dataType: { id: string } } =>
      typeof p.alias === "string" &&
      typeof p.dataType?.id === "string" &&
      !suppliedAliases.has(p.alias) &&
      !(p.variesByCulture && culture === null),
  );
  if (omitted.length === 0) return [];

  const dataTypeIds = Array.from(new Set(omitted.map((p) => p.dataType.id)));
  const batchResult = await chainCms("get-data-type-batch", { id: dataTypeIds });
  if (!batchResult.ok) return [];
  const dataTypes = new Map(batchResult.data.items.map((dt) => [dt.id, dt]));

  const presets: PresetValue[] = [];
  for (const prop of omitted) {
    const dataType = dataTypes.get(prop.dataType.id);
    if (!dataType) continue;
    const value = presetValueFor(dataType.editorAlias, dataType.values ?? []);
    if (value !== undefined) presets.push({ alias: prop.alias, value, editorAlias: dataType.editorAlias });
  }
  return presets;
}
