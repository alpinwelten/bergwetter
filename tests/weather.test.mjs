import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

// Only DOM plumbing is stubbed; the app's actual rendering and calculations run.
const element = () => ({ innerHTML:'', style:{}, addEventListener(){}, querySelector:element, querySelectorAll:()=>[] });
const context = vm.createContext({ URLSearchParams, document:{ querySelector:element, createElement:element, addEventListener(){} }, localStorage:{getItem:()=>null} });
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1].split('// --- Init ')[0], context);
const render = (name, h, elev=2000) => context[name](h,0,elev).innerHTML;
function hourly(models, count=13) {
  const h={time:Array.from({length:count},(_,i)=>`2026-09-05T${String(i).padStart(2,'0')}:00`)};
  for(const [id,vars] of Object.entries(models)) for(const [key,value] of Object.entries(vars)) h[`${key}_${id}`]=Array.isArray(value)?value:Array(count).fill(value);
  return h;
}
test('single freezing model cannot claim agreement',()=>{
  const out=render('renderFreezing',hourly({icon_d2:{freezing_level_height:2500}}));
  assert.doesNotMatch(out,/verlässlich|Enge Übereinstimmung|· Konsens/);
  assert.match(out,/keine Vergleichsbasis/i);
});
test('Best-Match must not add an independent vote to freezing mean',()=>{
  const out=render('renderFreezing',hourly({best_match:{freezing_level_height:1000},icon_d2:{freezing_level_height:2000},meteoswiss_icon_ch1:{freezing_level_height:3000}}));
  assert.match(out,/>2\.500<\/span>/);
});
test('missing precipitation cannot count as dry agreement',()=>{
  const out=render('renderReliability',hourly({icon_d2:{temperature_2m:5},meteoswiss_icon_ch1:{temperature_2m:5}}));
  assert.doesNotMatch(out,/Verlässlich|kein Niederschlag|alle trocken|Hohe Übereinstimmung/);
  assert.match(out,/unvollständig|Daten fehlen/i);
});
test('short horizon cannot claim a complete twelve hour comparison',()=>{
  const out=render('renderReliability',hourly({icon_d2:{temperature_2m:5,precipitation:0},meteoswiss_icon_ch1:{temperature_2m:5,precipitation:0}},3));
  assert.match(out,/unvollständig/i);
});
test('complete dry forecasts describe agreement rather than reliability',()=>{
  const out=render('renderReliability',hourly({icon_d2:{temperature_2m:5,precipitation:0},meteoswiss_icon_ch1:{temperature_2m:6,precipitation:0}}));
  assert.match(out,/Hohe Übereinstimmung/);
  assert.doesNotMatch(out,/Verlässlich/);
});
test('wet versus dry remains a disagreement',()=>{
  const out=render('renderReliability',hourly({icon_d2:{temperature_2m:5,precipitation:1},meteoswiss_icon_ch1:{temperature_2m:6,precipitation:0}}));
  assert.match(out,/Niederschlag.*uneinig/i);
});
test('snow estimate cannot assert snow at a dry location',()=>{
  const out=render('renderFreezing',hourly({icon_d2:{freezing_level_height:2000,precipitation:0}}),2500);
  assert.doesNotMatch(out,/Schnee bis zum Standort|am Standort eher Regen/);
  assert.match(out,/Schätzung/i);
});
test('zero freezing models show missing data without agreement',()=>{
  const out=render('renderFreezing',hourly({}));
  assert.match(out,/Kein Modell/);
  assert.doesNotMatch(out,/verlässlich|Enge Übereinstimmung/);
});
test('rain only in the last coming hour cannot be counted as dry agreement',()=>{
 const h=hourly({icon_d2:{temperature_2m:5,precipitation:0},meteoswiss_icon_ch1:{temperature_2m:5,precipitation:0}},13);
 h.precipitation_icon_d2[12]=1;
 assert.match(render('renderReliability',h),/uneinig/i);
});
test('past-hour rain does not enter the coming twelve-hour comparison',()=>{
 const h=hourly({icon_d2:{temperature_2m:5,precipitation:0},meteoswiss_icon_ch1:{temperature_2m:5,precipitation:0}},13);
 h.precipitation_icon_d2[0]=1;
 assert.doesNotMatch(render('renderReliability',h),/uneinig/i);
});
test('missing wind cannot imply negligible wind effect',()=>{
 const card=context.renderWind(null,null,null,null,null,null);
 assert.doesNotMatch(card.innerHTML,/kaum Windeinfluss/);
});
// Rohantwort wie von der API mit past_days=1: gestern und heute, Druck fällt 1 hPa je Stunde.
function rawWithYesterday(midnight, hoursYesterday=24){
  const start=midnight-hoursYesterday*3600, n=hoursYesterday+24;
  return {timezone:'Europe/Berlin',
    hourly:{time:Array.from({length:n},(_,k)=>start+k*3600),pressure_msl_best_match:Array.from({length:n},(_,k)=>1040-k)},
    daily:{time:[start,midnight],temperature_2m_max_best_match:[1,2]}};
}
const MIDNIGHT=Date.parse('2026-12-27T00:00+01:00')/1000;
test('forecast request includes the previous day for the pressure trend',()=>{
  assert.equal(new URL(context.forecastURL({lat:47,lon:11})).searchParams.get('past_days'),'1');
});
test('three-hour pressure trend is complete right after midnight',()=>{
  const d=context.prepareForecast(context.splitPastDay(rawWithYesterday(MIDNIGHT)));
  for(const i of [0,1,2,3,10]) assert.equal(context.pressureTrend(d,i),-3);
  assert.equal(context.pressureTrend(d,-1),null);
});
test('previous day stays out of hourly and daily forecast',()=>{
  const d=context.prepareForecast(context.splitPastDay(rawWithYesterday(MIDNIGHT)));
  assert.equal(d.hourly.time[0],'2026-12-27T00:00');
  assert.equal(d.hourly.time.length,24);
  assert.equal(d.hourly.pressure_msl_best_match.length,24);
  assert.deepEqual([...d.daily.time],['2026-12-27']);
  assert.deepEqual([...d.daily.temperature_2m_max_best_match],[2]);
});
test('previous day of 23 hours (clock change) is cut at midnight',()=>{
  const d=context.prepareForecast(context.splitPastDay(rawWithYesterday(Date.parse('2026-03-30T00:00+02:00')/1000,23)));
  assert.equal(d.hourly.time[0],'2026-03-30T00:00');
  assert.equal(context.pressureTrend(d,0),-3);
});
test('missing earlier pressure gives no trend instead of a steady one',()=>{
  const raw=rawWithYesterday(MIDNIGHT); raw.hourly.pressure_msl_best_match.fill(null,0,24);
  const d=context.prepareForecast(context.splitPastDay(raw));
  assert.equal(context.pressureTrend(d,0),null);
  assert.equal(context.pressureTrend(d,3),-3);
});
test('snow line on the main card warns about heavy precipitation',()=>{
  const out=render('renderFreezing',hourly({icon_d2:{freezing_level_height:2000}}));
  assert.match(out,/bei kräftigem Niederschlag auch deutlich tiefer/);
});
