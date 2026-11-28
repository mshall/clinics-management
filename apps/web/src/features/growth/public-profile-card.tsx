import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ArrowUpRight, BadgeCheck, Check, CircleAlert, Clock, Copy, Languages, MapPin, Phone, RefreshCw, Share2, Star, Stethoscope } from "lucide-react";
import { EmptyState, Skeleton, StatusChip } from "@/brand/ui-kit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { localeForLanguage } from "@/lib/locale-display";
import { formatMoneyAmount } from "@/lib/money-display";
import { useProfilePreview, type ProfileDoctor, type ProfilePreview } from "./growth-api";
import { missingTarget, notReadyReasons, priceRange, weekdayLabel } from "./public-profile-logic";

function initials(name: string): string {
  const parts = name.replace(/^(dr\.?|د\.?)\s*/i, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
}

function Section({ icon, title, children, testId }: { icon: ReactNode; title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><span aria-hidden className="text-primary">{icon}</span>{title}</h3>
      {children}
    </section>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-4" data-testid="profile-skeleton" aria-hidden>
      <div className="flex items-center gap-3"><Skeleton className="size-14 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-3 w-1/3" /></div></div>
      <Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-5/6" />
      <div className="grid gap-2 sm:grid-cols-2"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
      <Skeleton className="h-2 w-full" />
    </div>
  );
}

function Meter({ percent, min, label, value }: { percent: number; min: number; label: string; value: string }) {
  const ok = percent >= min;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="font-medium">{label}</span><span className="ltr-nums text-xs text-muted-foreground" data-testid="profile-percent">{value}</span></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={value} className="relative h-2.5 overflow-hidden rounded-full bg-muted" data-testid="profile-meter">
        <div className={`h-full rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none ${ok ? "bg-[hsl(var(--success))]" : "bg-[hsl(var(--warning))]"}`} style={{ width: `${Math.max(2, Math.min(100, percent))}%` }} />
        <span aria-hidden className="absolute inset-y-0 w-px bg-foreground/40" style={{ insetInlineStart: `${min}%` }} />
      </div>
    </div>
  );
}

/**
 * "Your public profile" (Growth): the public booking page shown INLINE. `page` is the payload of GET /public/booking-pages/:slug (same service call), so what is drawn here
 * cannot drift from what patients open; the extras (completeness, rating, badge, hours) come from the same listing, profile and clinic rows. No "open page" button by design.
 */
export function PublicProfileCard({ clinicId }: { clinicId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const isAr = lang.startsWith("ar");
  const locale = localeForLanguage(lang);
  const q = useProfilePreview(clinicId);
  const p = q.data;
  return (
    <Card data-testid="profile-preview" aria-busy={q.isPending} className="min-w-0 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle className="text-base">{t("growth.profile.title")}</CardTitle>
          <CardDescription>{t("growth.profile.hint")}</CardDescription>
        </div>
        {q.isFetching && !q.isPending ? <RefreshCw aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground motion-safe:animate-spin" /> : null}
      </CardHeader>
      <CardContent className="space-y-5">
        {q.isPending ? <ProfileSkeleton /> : null}
        {q.isError ? <EmptyState tone="error" compact title={t("growth.loadError")} action={<Button size="sm" variant="outline" onClick={() => void q.refetch()}>{t("growth.retry")}</Button>} /> : null}
        {p ? <ProfileBody p={p} clinicId={clinicId} isAr={isAr} locale={locale} /> : null}
      </CardContent>
    </Card>
  );
}

function ProfileBody({ p, clinicId, isAr, locale }: { p: ProfilePreview; clinicId: string; isAr: boolean; locale: string }) {
  const { t } = useTranslation();
  const page = p.page;
  const clinicName = isAr ? p.nameAr || p.nameEn : p.nameEn;
  const c = page?.clinic;
  const address = c ? (isAr ? c.addressAr || c.addressEn : c.addressEn || c.addressAr) : null;
  const currency = c?.currency ?? "EGP";
  const money = (v: number) => formatMoneyAmount(v, currency, locale);
  const range = priceRange((page?.appointmentTypes ?? []).map((a) => a.feeAmount));
  const reasons = notReadyReasons(p);
  const langs = [...new Set(p.doctors.flatMap((d) => d.languages))];
  const missingClinic = p.completeness.clinicMissing;
  const doctorsMissing = p.doctors.filter((d) => d.missing.length > 0);
  const anyMissing = missingClinic.length > 0 || doctorsMissing.length > 0;
  const [copied, setCopied] = useState(false);
  const link = p.pageUrl;
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); toast.success(t("growth.profile.copied")); window.setTimeout(() => setCopied(false), 2000); } catch { toast.error(t("growth.profile.copyFailed")); }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => { if (!link) return; try { await navigator.share({ title: clinicName, url: link }); } catch { /* the person closed the share sheet */ } };
  const dayList = (days: number[]) => days.map((d) => weekdayLabel(d, locale)).join(" · ");
  return (
    <>
      <div className="flex items-start gap-3" data-testid="profile-identity">
        {c?.logoUrl ? <img src={c.logoUrl} alt={t("growth.profile.logoAlt", { name: clinicName })} className="size-14 shrink-0 rounded-xl border bg-card object-contain" /> : <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-xl bg-primary/10 text-lg font-semibold text-primary">{initials(clinicName) || "K"}</span>}
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-lg font-semibold leading-tight" data-testid="profile-name" dir="auto">{clinicName}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusChip tone={p.ready ? "good" : "warn"} dot><span data-testid="profile-ready" data-ready={String(p.ready)}>{p.ready ? t("growth.profile.ready") : t("growth.profile.notReady")}</span></StatusChip>
            {p.verification.badge !== "NONE" ? <StatusChip tone={p.verification.badge === "VERIFIED" ? "info" : "warn"} dot={false}><BadgeCheck aria-hidden className="size-3.5" /><span data-testid="profile-badge" data-badge={p.verification.badge}>{t(`growth.profile.badge.${p.verification.badge}`)}</span></StatusChip> : <StatusChip tone="neutral" dot={false}><span data-testid="profile-badge" data-badge="NONE">{t("growth.profile.badge.NONE")}</span></StatusChip>}
          </div>
          <p className="flex items-center gap-1 text-sm text-muted-foreground" data-testid="profile-rating">
            <Star aria-hidden className={`size-4 ${p.rating ? "fill-[hsl(var(--warning))] text-[hsl(var(--warning))]" : ""}`} />
            {p.rating ? <span className="ltr-nums">{t("growth.profile.rating", { average: p.rating.average.toLocaleString(locale, { maximumFractionDigits: 1 }), count: p.rating.count })}</span> : t("growth.profile.noRating")}
          </p>
        </div>
      </div>

      {reasons.length ? (
        <ul className="space-y-1 rounded-lg border border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning)/0.08)] p-3 text-sm" data-testid="profile-not-ready">
          {reasons.map((r) => <li key={r} className="flex items-start gap-2"><CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-[hsl(var(--warning))]" />{t(`growth.profile.notReadyWhy.${r}`)}</li>)}
        </ul>
      ) : null}

      <Section icon={<MapPin className="size-3.5" />} title={t("growth.profile.contact")} testId="profile-contact">
        <p className="text-sm" dir="auto" data-testid="profile-address">{address?.trim() ? address : <span className="text-muted-foreground">{t("growth.profile.noAddress")}</span>}</p>
        <div className="flex flex-wrap gap-2">
          {c?.phone ? <Button asChild size="sm" variant="outline" className="min-h-9"><a href={`tel:${c.phone}`} data-testid="profile-phone"><Phone aria-hidden className="size-4" /><span dir="ltr">{c.phone}</span></a></Button> : <span className="text-xs text-muted-foreground">{t("growth.profile.noPhone")}</span>}
          {c?.locationUrl ? <Button asChild size="sm" variant="outline" className="min-h-9"><a href={c.locationUrl} target="_blank" rel="noreferrer" data-testid="profile-directions"><MapPin aria-hidden className="size-4" />{t("growth.profile.directions")}</a></Button> : <span className="inline-flex items-center text-xs text-muted-foreground" data-testid="profile-no-map">{t("growth.profile.noMap")}</span>}
        </div>
      </Section>

      <div className="grid gap-5 sm:grid-cols-2">
        <Section icon={<Clock className="size-3.5" />} title={t("growth.profile.hours")} testId="profile-hours">
          {p.hours ? <p className="text-sm ltr-nums">{t("growth.profile.hoursOpen", { from: p.hours.opening, to: p.hours.closing })}</p> : <p className="text-sm text-muted-foreground">{t("growth.profile.noHours")}</p>}
        </Section>
        <Section icon={<Languages className="size-3.5" />} title={t("growth.profile.languages")} testId="profile-languages">
          {langs.length ? <ul className="flex flex-wrap gap-1.5">{langs.map((l) => <li key={l} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{t(`growth.profile.lang.${l}`, { defaultValue: l.toUpperCase() })}</li>)}</ul> : <p className="text-sm text-muted-foreground">-</p>}
        </Section>
      </div>

      <Section icon={<Stethoscope className="size-3.5" />} title={t("growth.profile.doctors")} testId="profile-doctors">
        {p.doctors.length ? (
          <ul className="space-y-2">
            {p.doctors.map((d, i) => <DoctorRow key={d.clinicianId} d={d} isAr={isAr} dayList={dayList} index={i} />)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{t("growth.profile.noDoctors")}</p>}
      </Section>

      <Section icon={<Stethoscope className="size-3.5" />} title={t("growth.profile.services")} testId="profile-services">
        {page && page.appointmentTypes.length ? (
          <>
            {range ? <p className="text-sm font-medium ltr-nums" data-testid="profile-price-range">{range.min === range.max ? money(range.min) : t("growth.profile.priceRange", { min: money(range.min), max: money(range.max) })}</p> : null}
            <ul className="divide-y rounded-lg border text-sm">
              {page.appointmentTypes.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 break-words" dir="auto">{isAr ? a.nameAr || a.nameEn : a.nameEn}</span>
                  <span className="shrink-0 text-muted-foreground ltr-nums">{t("growth.profile.minutes", { count: a.durationMinutes })} · {a.feeAmount ? money(Number(a.feeAmount)) : t("growth.profile.noFee")}</span>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="text-sm text-muted-foreground">{t("growth.profile.noServices")}</p>}
        <p className="flex items-center gap-2 text-xs text-muted-foreground"><span className="inline-flex min-h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground" aria-hidden>{t("growth.profile.book")}</span>{t("growth.profile.bookHint")}</p>
      </Section>

      <section className="space-y-3 rounded-xl border bg-muted/30 p-3" data-testid="profile-completeness">
        {p.completeness.percent === null ? <p className="text-sm text-muted-foreground">{t("growth.profile.meterNone")}</p> : (
          <>
            <Meter percent={p.completeness.percent} min={p.completeness.minPercent} label={t("growth.profile.meter")} value={t("growth.profile.meterValue", { percent: p.completeness.percent.toLocaleString(locale) })} />
            <p className="text-xs text-muted-foreground">{t("growth.profile.meterTarget", { min: p.completeness.minPercent.toLocaleString(locale) })}</p>
          </>
        )}
        {anyMissing ? (
          <div className="space-y-2" data-testid="profile-missing">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("growth.profile.missingTitle")}</h3>
            <ul className="space-y-1.5">
              {missingClinic.map((k) => (
                <li key={`c-${k}`} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid={`profile-missing-${k}`}>
                  <span>{t(`growth.profile.missing.${k}`)}</span>
                  <Button asChild size="sm" variant="outline" className="min-h-9"><Link to={missingTarget(k, clinicId)}>{t("growth.profile.fix")}<ArrowUpRight aria-hidden className="size-4 rtl:-scale-x-100" /></Link></Button>
                </li>
              ))}
              {doctorsMissing.map((d) => d.missing.map((k) => (
                <li key={`${d.clinicianId}-${k}`} className="flex flex-wrap items-center justify-between gap-2 text-sm" data-testid={`profile-missing-${d.clinicianId}-${k}`}>
                  <span><span className="text-muted-foreground" dir="auto">{isAr ? d.nameAr : d.nameEn} · </span>{t(`growth.profile.missing.${k}`)}</span>
                  <Button asChild size="sm" variant="outline" className="min-h-9"><Link to={missingTarget(k, clinicId, d.listingId)}>{t("growth.profile.fix")}<ArrowUpRight aria-hidden className="size-4 rtl:-scale-x-100" /></Link></Button>
                </li>
              )))}
            </ul>
          </div>
        ) : p.completeness.percent !== null ? <p className="flex items-center gap-2 text-sm" data-testid="profile-complete"><Check aria-hidden className="size-4 text-[hsl(var(--success))]" />{t("growth.profile.complete")}</p> : null}
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t pt-3" data-testid="profile-link-row">
        {link ? (
          <>
            <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1.5 text-xs" dir="ltr" data-testid="profile-link" title={link}>{link}</code>
            <Button type="button" size="sm" variant="ghost" className="min-h-9" onClick={() => void copy()} data-testid="profile-copy" aria-label={t("growth.profile.copy")} title={t("growth.profile.copy")}>{copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}<span className="sr-only sm:not-sr-only">{t("growth.profile.copy")}</span></Button>
            {canShare ? <Button type="button" size="sm" variant="ghost" className="min-h-9" onClick={() => void share()} data-testid="profile-share"><Share2 aria-hidden className="size-4" /><span className="sr-only sm:not-sr-only">{t("growth.profile.share")}</span></Button> : null}
          </>
        ) : <p className="text-xs text-muted-foreground">{t("growth.profile.noLink")}</p>}
      </div>
    </>
  );
}

function DoctorRow({ d, isAr, dayList, index }: { d: ProfileDoctor; isAr: boolean; dayList: (days: number[]) => string; index: number }) {
  const { t, i18n } = useTranslation();
  const name = isAr ? d.nameAr : d.nameEn;
  const title = isAr ? d.titleAr : d.titleEn;
  return (
    <li className="flex items-start gap-3 rounded-lg border p-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300" style={{ animationDelay: `${Math.min(index, 5) * 60}ms` }} data-testid={`profile-doctor-${d.clinicianId}`}>
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{initials(name) || "D"}</span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium leading-tight" dir="auto">{name}</p>
        {title ? <p className="text-sm text-muted-foreground" dir="auto">{title}</p> : null}
        <p className="text-xs text-muted-foreground">
          {d.specialty ? t(`clinicalSpecialties.${d.specialty}`, { defaultValue: d.specialty }) : null}
          {d.specialty && d.yearsExperience != null ? " · " : null}
          {d.yearsExperience != null ? <span className="ltr-nums">{t("growth.profile.years", { count: d.yearsExperience })}</span> : null}
        </p>
        <p className="text-xs text-muted-foreground" data-testid={`profile-weekdays-${d.clinicianId}`}>{d.weekdays.length ? `${t("growth.profile.weekly")}: ${dayList(d.weekdays)}` : t("growth.profile.noWeekly")}</p>
      </div>
      <span className="ltr-nums shrink-0 text-xs text-muted-foreground" title={t("growth.profile.meter")} lang={i18n.language}>{d.completenessPercent}%</span>
    </li>
  );
}
