import type { CalendarEventMeta } from "../types/adapter";

function unfold(text: string): string {
  return text.replace(/\r?\n[ \t]/g, "");
}

function splitProperty(line: string): { name: string; value: string } | null {
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ":" && !inQuotes) {
      const head = line.slice(0, index);
      const separator = head.indexOf(";");
      const name = (separator === -1 ? head : head.slice(0, separator)).trim().toUpperCase();
      return { name, value: line.slice(index + 1) };
    }
  }
  return null;
}

function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_match: string, token: string) =>
    token === "n" || token === "N" ? "\n" : token);
}

export function parseIcsCalendarEvent(body: string | null | undefined): CalendarEventMeta | null {
  if (typeof body !== "string" || body.trim() === "") return null;
  const lines = unfold(body).split(/\r?\n/);
  const event: CalendarEventMeta = { summary: "", dtStart: "", dtEnd: "", location: "", organizer: "" };
  let inEvent = false;
  let found = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") { inEvent = true; found = true; continue; }
    if (upper === "END:VEVENT") { if (inEvent) break; continue; }
    if (!inEvent) continue;
    const property = splitProperty(line);
    if (property === null) continue;
    switch (property.name) {
      case "SUMMARY": event.summary = unescapeText(property.value).trim(); break;
      case "DTSTART": event.dtStart = unescapeText(property.value).trim(); break;
      case "DTEND": event.dtEnd = unescapeText(property.value).trim(); break;
      case "LOCATION": event.location = unescapeText(property.value).trim(); break;
      case "ORGANIZER": event.organizer = unescapeText(property.value).trim(); break;
      default: break;
    }
  }
  return found ? event : null;
}
