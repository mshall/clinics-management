import { BadRequestException } from "@nestjs/common";

/**
 * A saved dashboard arrangement is rebuilt from the allow-listed parts only (ADR-112): widget ids, sizes and short option values.
 * Anything else is dropped, so a row can never carry free text or record data whatever the browser sends.
 */
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const SIZES = ["s", "m", "l", "t", "xl"];
const BREAKPOINTS = ["wide", "medium", "narrow"];
const MAX = 60;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const entries = (v: unknown) => (isObject(v) ? Object.entries(v).slice(0, 20) : []);

export function checkKey(name: string, value: unknown): string {
  if (!isId(value)) throw new BadRequestException(`${name} is not valid`);
  return value;
}

export function cleanLayout(raw: unknown) {
  if (!isObject(raw) || raw.schemaVersion !== 1 || !isId(raw.templateId) || !isId(raw.dashboardId) || !Number.isSafeInteger(raw.templateVersion) || !Array.isArray(raw.instances) || raw.instances.length > MAX)
    throw new BadRequestException("layout is not a dashboard layout");
  const instances = raw.instances.map((x: unknown) => {
    if (!isObject(x) || !isId(x.instanceId) || !isId(x.typeId) || !SIZES.includes(x.size as string) || !Number.isSafeInteger(x.schemaVersion))
      throw new BadRequestException("layout holds a widget that is not valid");
    const sizes = Object.fromEntries(entries(x.sizes).filter(([bp, s]) => BREAKPOINTS.includes(bp) && SIZES.includes(s as string)) as Array<[string, string]>);
    const options = Object.fromEntries(entries(x.options).filter(([k, v]) => ID.test(k) && (typeof v === "boolean" || Number.isFinite(v) || isId(v))) as Array<[string, string | number | boolean]>);
    return {
      instanceId: x.instanceId, typeId: x.typeId, schemaVersion: x.schemaVersion as number, size: x.size as string, hidden: x.hidden === true,
      ...(Object.keys(sizes).length ? { sizes } : {}), ...(Object.keys(options).length ? { options } : {}),
    };
  });
  const orders = Object.fromEntries(
    entries(raw.orders).filter(([bp, o]) => BREAKPOINTS.includes(bp) && Array.isArray(o)).map(([bp, o]) => [bp, (o as unknown[]).filter(isId).slice(0, MAX)]),
  );
  return {
    schemaVersion: 1, templateId: raw.templateId, templateVersion: raw.templateVersion as number, dashboardId: raw.dashboardId, instances,
    ...(Object.keys(orders).length ? { orders } : {}),
  };
}
