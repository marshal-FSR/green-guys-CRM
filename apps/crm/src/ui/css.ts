/** One stylesheet for every page. Colors come from the Brand page as CSS variables. Phone first; laptop gets a sidebar. */
export const CSS = `
@font-face{font-family:Inter;font-style:normal;font-display:swap;font-weight:100 900;src:url(/static/inter.woff2) format("woff2")}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--sand);color:var(--ink);font-size:16px;line-height:1.45}
a{color:var(--green)}
h1{font-size:1.55rem;margin:.2rem 0 1rem;letter-spacing:-.02em;line-height:1.2}
h2{font-size:1.15rem;margin:1.4rem 0 .6rem;letter-spacing:-.01em}
h3{font-size:1rem;margin:1rem 0 .4rem}
small,.muted{color:#5d6a63}
.demo{background:#fff4cf;color:#5a4300;font-size:.8rem;text-align:center;padding:.3rem .6rem;border-bottom:1px solid #ecd98f}
.top{background:var(--green);color:#fff;display:flex;align-items:center;gap:.6rem;padding:.55rem .9rem;position:sticky;top:0;z-index:50}
.top a{color:#fff;text-decoration:none}
.brandmark{display:flex;align-items:center;gap:.5rem;font-weight:800;font-size:1.15rem;letter-spacing:-.02em}
.brandmark img{height:32px;width:auto;border-radius:6px;background:#fff}
.top .search{margin-left:auto}
.top .search input{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:10px;padding:.45rem .7rem;width:11rem;font:inherit}
.top .search input::placeholder{color:rgba(255,255,255,.75)}
.shell{display:flex;min-height:calc(100vh - 90px)}
.side{display:none}
main{flex:1;min-width:0;padding:1rem .9rem 6rem;max-width:1180px;margin:0 auto;width:100%}
.tabs-bottom{position:fixed;bottom:0;left:0;right:0;background:#fff;border-top:1px solid #e3ddd2;display:flex;z-index:60;padding-bottom:env(safe-area-inset-bottom)}
.tabs-bottom a{flex:1;text-align:center;padding:.55rem 0 .5rem;font-size:.72rem;color:#4b5650;text-decoration:none;font-weight:600}
.tabs-bottom a .ic{display:block;font-size:1.3rem;line-height:1.2}
.tabs-bottom a.on{color:var(--green)}
.more-sheet{display:none;position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:70}
.more-sheet.open{display:block}
.more-sheet nav{position:absolute;bottom:0;left:0;right:0;background:#fff;border-radius:18px 18px 0 0;padding:1rem;max-height:80vh;overflow:auto;display:grid;grid-template-columns:1fr 1fr;gap:.4rem}
.more-sheet nav a{display:block;padding:.85rem;border-radius:12px;background:var(--sand);text-decoration:none;color:var(--ink);font-weight:600}
@media (min-width:900px){
  .side{display:block;width:230px;flex:none;background:#fff;border-right:1px solid #e3ddd2;padding:1rem .6rem;position:sticky;top:52px;height:calc(100vh - 52px);overflow:auto}
  .side a{display:flex;gap:.6rem;align-items:center;padding:.55rem .75rem;border-radius:10px;color:var(--ink);text-decoration:none;font-weight:550;font-size:.95rem}
  .side a:hover{background:var(--sand)}
  .side a.on{background:var(--green);color:#fff}
  .side .sec{font-size:.7rem;text-transform:uppercase;letter-spacing:.08em;color:#7a857f;margin:1rem .75rem .3rem}
  .tabs-bottom{display:none}
  main{padding:1.5rem 2rem 3rem}
  .top .search input{width:18rem}
}
.card{overflow-x:auto;background:#fff;border-radius:16px;padding:1rem;box-shadow:0 1px 2px rgba(29,37,33,.06),0 2px 10px rgba(29,37,33,.04);margin-bottom:1rem;border:1px solid #ece6db}
.card h2:first-child,.card h3:first-child{margin-top:0}
.grid{display:grid;gap:1rem;grid-template-columns:1fr}
@media (min-width:700px){.grid.two{grid-template-columns:1fr 1fr}.grid.three{grid-template-columns:repeat(3,1fr)}}
@media (min-width:1100px){.grid.cards{grid-template-columns:repeat(2,1fr)}}
.row{display:flex;gap:.6rem;align-items:center;flex-wrap:wrap}
.spread{display:flex;justify-content:space-between;align-items:center;gap:.6rem;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:46px;padding:.6rem 1.1rem;border-radius:12px;border:1px solid #d6cfc2;background:#fff;color:var(--ink);font:inherit;font-weight:650;text-decoration:none;cursor:pointer;white-space:nowrap}
.btn.primary{background:var(--green);border-color:var(--green);color:#fff}
.btn.leaf{background:var(--leaf);border-color:var(--leaf);color:#13301e}
.btn.danger{background:#fff;border-color:#c8553d;color:#a33b25}
.btn.big{min-height:60px;font-size:1.15rem;padding:.8rem 1.4rem;width:100%;border-radius:14px}
.btn.small{min-height:36px;padding:.35rem .75rem;font-size:.88rem;border-radius:10px}
.btn:disabled{opacity:.5}
.pill{display:inline-block;padding:.15rem .55rem;border-radius:999px;font-size:.78rem;font-weight:650;background:#eef3ef;color:var(--green);white-space:nowrap}
.pill.amber{background:#fff1d6;color:#8a5a00}.pill.red{background:#fde4df;color:#a33b25}.pill.gray{background:#eceae6;color:#555}.pill.blue{background:#e3effa;color:#1d5a8c}.pill.green{background:#e2f2dc;color:#25652f}
label{display:block;font-weight:600;font-size:.9rem;margin:.6rem 0 .25rem}
input,select,textarea{font:inherit;width:100%;padding:.7rem .75rem;border:1px solid #d6cfc2;border-radius:10px;background:#fff;color:var(--ink);min-height:46px}
textarea{min-height:90px}
input[type=checkbox],input[type=radio]{width:auto;min-height:0;transform:scale(1.3);margin-right:.5rem}
.check{display:flex;align-items:center;font-weight:500}
.form-row{display:grid;gap:0 .8rem;grid-template-columns:1fr}
@media (min-width:700px){.form-row{grid-template-columns:1fr 1fr}.form-row.three{grid-template-columns:1fr 1fr 1fr}}
table{width:100%;border-collapse:collapse;font-size:.95rem}
@media (max-width:600px){table.stack thead{display:none}table.stack tr{display:grid;grid-template-columns:auto 1fr auto;gap:.2rem .6rem;padding:.6rem 0;border-bottom:1px solid #f0ebe2}table.stack td{border:0;padding:0}table.stack td.hide-phone{display:none}}
th{text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;color:#6b766f;padding:.5rem;border-bottom:1px solid #e6e0d5}
td{padding:.6rem .5rem;border-bottom:1px solid #f0ebe2;vertical-align:top}
td.num,th.num{text-align:right;white-space:nowrap}
.list a.item{display:block;text-decoration:none;color:inherit;padding:.8rem .2rem;border-bottom:1px solid #f0ebe2}
.list a.item:hover{background:#fbf9f5}
.item .t{font-weight:650}
.stat{font-size:1.7rem;font-weight:800;letter-spacing:-.02em}
.stat-label{font-size:.8rem;color:#5d6a63;text-transform:uppercase;letter-spacing:.06em}
.stats{display:grid;grid-template-columns:repeat(2,1fr);gap:.8rem}
@media (min-width:900px){.stats{grid-template-columns:repeat(4,1fr)}}
.stats a{text-decoration:none;color:inherit}
.flash{background:#e2f2dc;border:1px solid #bfe0b2;color:#1f4d27;padding:.75rem 1rem;border-radius:12px;margin-bottom:1rem}
.warn{background:#fff4d6;border:1px solid #f0d58a;color:#5a4300;padding:.75rem 1rem;border-radius:12px;margin-bottom:1rem}
.bad{background:#fde4df;border:1px solid #f1b8ab;color:#7d2a17;padding:.75rem 1rem;border-radius:12px;margin-bottom:1rem}
.toolbar{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin-bottom:1rem}
.toolbar input[type=search]{flex:1;min-width:12rem}
.toolbar select{width:auto}
.views{display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.6rem}
.views a{font-size:.85rem}
.tabs{display:flex;gap:.3rem;overflow-x:auto;border-bottom:1px solid #e3ddd2;margin-bottom:1rem;scrollbar-width:none}
.tabs a{padding:.6rem .9rem;text-decoration:none;color:#4b5650;font-weight:600;border-bottom:3px solid transparent;white-space:nowrap}
.tabs a.on{color:var(--green);border-color:var(--green)}
.timeline{list-style:none;padding:0;margin:0}
.timeline li{padding:.5rem 0 .5rem 1.1rem;border-left:2px solid #dcd5c8;position:relative;font-size:.92rem}
.timeline li:before{content:"";position:absolute;left:-6px;top:.85rem;width:10px;height:10px;border-radius:50%;background:var(--leaf)}
.kv{display:grid;grid-template-columns:auto 1fr;gap:.3rem 1rem;font-size:.95rem}
.kv dt{color:#5d6a63}.kv dd{margin:0;font-weight:550}
.access{background:#fff8e6;border:1px solid #f0dca6;border-radius:14px;padding:.8rem 1rem}
.access strong{font-size:1.05rem}
.big-num{font-size:2.2rem;font-weight:800;letter-spacing:-.03em}
.options{display:grid;gap:1rem;grid-template-columns:1fr}
@media (min-width:900px){.options{grid-template-columns:repeat(3,1fr)}}
.option{border:2px solid #e3ddd2;border-radius:16px;padding:1rem;background:#fff;position:relative}
.option.best{border-color:var(--leaf)}
.option.chosen{border-color:var(--green);box-shadow:0 0 0 3px rgba(31,95,58,.15)}
.option .tier{font-size:.75rem;text-transform:uppercase;letter-spacing:.08em;color:#6b766f;font-weight:700}
.option .price{font-size:1.6rem;font-weight:800;letter-spacing:-.02em}
.map{height:420px;border-radius:14px;overflow:hidden;border:1px solid #e3ddd2}
.board{display:flex;gap:.8rem;overflow-x:auto;padding-bottom:1rem;align-items:flex-start}
.col{background:#ece6db;border-radius:14px;padding:.6rem;min-width:240px;width:240px;flex:none}
.col h3{font-size:.85rem;margin:.2rem .3rem .6rem;display:flex;justify-content:space-between}
.kcard{background:#fff;border-radius:12px;padding:.65rem .7rem;margin-bottom:.5rem;box-shadow:0 1px 2px rgba(0,0,0,.06);cursor:grab;border-left:4px solid var(--leaf);font-size:.92rem}
.kcard.stale{border-left-color:#e2a52b;background:#fffaf0}
.kcard a{text-decoration:none;color:inherit}
.day-col{background:#fff;border-radius:14px;border:1px solid #e9e3d8;padding:.6rem;min-height:120px}
.day-col.rain{background:#eef5fb;border-color:#bcd6ec}
.day-col h3{margin:.1rem .2rem .5rem;font-size:.92rem;display:flex;justify-content:space-between;gap:.4rem}
.week{display:grid;gap:.7rem;grid-template-columns:1fr}
@media (min-width:900px){.week{grid-template-columns:repeat(5,1fr)}.week.seven{grid-template-columns:repeat(7,1fr)}}
[data-drag-id]{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.vchip{display:block;background:var(--sand);border-radius:10px;padding:.45rem .55rem;margin-bottom:.4rem;font-size:.85rem;text-decoration:none;color:inherit;border-left:4px solid var(--leaf);cursor:grab}
.vchip.done{border-left-color:#9aa3a0;opacity:.75}.vchip.proposed{border-left-style:dashed;border-left-color:#e2a52b;background:#fff8ea}
.vchip.dragging,.kcard.dragging{opacity:.4}
.drop-hint{outline:2px dashed var(--leaf);outline-offset:2px}
.month{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
.month div{background:#fff;border-radius:8px;min-height:74px;padding:.3rem;font-size:.75rem;border:1px solid #eee7dc}
.month .dn{font-weight:700}
.month .out{opacity:.4}
.photos{display:grid;grid-template-columns:repeat(2,1fr);gap:.5rem}
@media (min-width:700px){.photos{grid-template-columns:repeat(4,1fr)}}
.photos img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;background:#ddd}
.sig-pad{width:100%;height:180px;border:2px dashed #bdb4a5;border-radius:12px;background:#fff;touch-action:none}
.terms{max-height:260px;overflow:auto;border:1px solid #e3ddd2;border-radius:12px;padding:1rem;background:#fcfbf8;font-size:.9rem;white-space:pre-wrap}
.code-box{font-size:2rem;font-weight:800;letter-spacing:.3em;text-align:center;background:#fff4cf;border-radius:12px;padding:.6rem}
.cust-top{background:var(--green);color:#fff;padding:1rem;text-align:center}
.cust-top .brandmark{justify-content:center}
.cust main{max-width:640px}
.ctabs{display:flex;gap:.3rem;margin:0 0 1rem;background:#fff;border-radius:14px;padding:.3rem;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.ctabs a{flex:1;display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.45rem .2rem;border-radius:10px;text-decoration:none;color:var(--charcoal);font-size:.78rem;font-weight:600;min-width:0}
.ctabs a .ci{font-size:1.25rem;line-height:1}
.ctabs a.on{background:var(--green);color:#fff}
@media (max-width:699px){.ctabs{position:fixed;left:0;right:0;bottom:0;margin:0;border-radius:0;z-index:20;padding:.3rem .3rem calc(.3rem + env(safe-area-inset-bottom));box-shadow:0 -1px 6px rgba(0,0,0,.12)}.cust main{padding-bottom:5.5rem}}
.cust .list div.item{padding:.8rem .2rem;border-bottom:1px solid #f0ebe2}.cust .list div.item:last-child{border-bottom:0}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:.6rem;margin-bottom:1rem}
@media (min-width:900px){.tiles{grid-template-columns:repeat(4,1fr)}}
.tile{background:#fff;border-radius:14px;padding:.8rem .9rem;box-shadow:0 1px 3px rgba(0,0,0,.08);display:flex;flex-direction:column;min-width:0}
.tile small{color:#5d6a63;font-weight:600}.tile strong{font-size:1.5rem;letter-spacing:-.02em;line-height:1.25}.tile span{font-size:.8rem;color:#5d6a63}
.tile.hero{background:var(--green);color:#fff}.tile.hero small,.tile.hero span{color:#dcebe0}
.tile .up{color:#25652f}.tile .down{color:#a33b25}
.viz .stack{display:flex;gap:2px;height:26px;border-radius:6px;overflow:hidden;margin-bottom:.7rem}
.viz .stack span{min-width:3px}
.legend{width:100%;font-size:.92rem}.legend td{padding:.25rem .2rem;border:0}.legend i{display:inline-block;width:.75rem;height:.75rem;border-radius:3px;margin-right:.5rem;vertical-align:-1px}
.legend tr.total td{border-top:1px solid #e3ddd2;font-weight:700}
.steps{width:100%}.steps td{padding:.45rem .2rem;vertical-align:top}.steps tr.strong td{font-weight:750;background:#f7f4ee}
.stepn{display:inline-flex;align-items:center;justify-content:center;width:1.35rem;height:1.35rem;border-radius:50%;background:var(--green);color:#fff;font-size:.72rem;font-weight:700;margin-right:.45rem}
.check-row{display:flex;gap:.6rem;padding:.6rem 0;border-top:1px solid #f0ebe2}.check-row:first-of-type{border-top:0}
.pb{padding:.65rem 0;border-top:1px solid #f0ebe2}.pb:first-of-type{border-top:0}.pb summary{font-weight:500}
.rows5 .r,.rows2 .r{display:grid;gap:.2rem .6rem;grid-template-columns:1fr 1fr;padding:.5rem 0;border-top:1px solid #f0ebe2}
.rows5 .r label,.rows2 .r label{margin:0;font-size:.78rem;font-weight:500}
.rows5 .r label:first-child{grid-column:1/-1}
.rows2 .r{grid-template-columns:2fr 1fr}
@media (min-width:900px){.rows5 .r{grid-template-columns:2fr 1fr 1fr 1fr 1fr}.rows5 .r label:first-child{grid-column:auto}}
.clock-row{display:flex;justify-content:space-between;align-items:center;gap:.6rem;padding:.7rem .6rem;border-top:1px solid #f0ebe2;border-radius:10px}
.clock-row.on{background:#e9f4e4}.clock-row .btn{min-width:6.5rem}
.answer p{margin:.5rem 0}.answer ul{margin:.4rem 0;padding-left:1.2rem}.answer li{margin:.3rem 0}.answer{font-size:1.05rem;line-height:1.5}
.card.bad-edge{border-left:5px solid #a33b25}.card.good-edge{border-left:5px solid var(--leaf)}
.chart{margin:0}
.chart .plot{position:relative;display:flex;align-items:flex-end;gap:2px;height:170px;border-bottom:1px solid #d9d2c5;padding-top:1.4rem}
.chart .bcol{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;min-width:0}
.chart .bar{position:relative;width:62%;max-width:46px;background:var(--green);border-radius:4px 4px 0 0}
.chart .bcol:hover .bar{opacity:.82}
.chart .bar b{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);font-size:.72rem;font-weight:650;white-space:nowrap;color:var(--ink);padding-bottom:2px}
.chart .bcol:last-child .bar b{left:auto;right:0;transform:none}
.chart .target{position:absolute;left:0;right:0;border-top:2px dashed #1d2521;height:0;pointer-events:none}
.chart .target span{position:absolute;left:0;bottom:3px;font-size:.72rem;color:#5d6a63;background:rgba(255,255,255,.85);padding:0 .2rem}
.chart .axis{display:flex;gap:2px;margin-top:.25rem}.chart .axis span{flex:1;text-align:center;font-size:.68rem;color:#5d6a63;min-width:0;overflow:hidden;white-space:nowrap}
.nums{margin-top:.4rem;font-size:.9rem}.nums summary{font-weight:500;color:#5d6a63}
.rb{display:grid;grid-template-columns:minmax(7rem,38%) 1fr auto;gap:.6rem;align-items:center;padding:.4rem 0}
.rb-t{background:#efeae0;border-radius:4px;height:14px;overflow:hidden}.rb-t span{display:block;height:100%;background:var(--green);border-radius:0 4px 4px 0}
.rb-v{font-weight:700;min-width:2rem;text-align:right}.rb-l{font-size:.92rem}
.todo{border-left:5px solid var(--leaf)}
.todo-row{display:flex;justify-content:space-between;align-items:center;gap:.6rem;padding:.6rem 0;border-top:1px solid #f0ebe2;text-decoration:none;color:inherit;font-weight:600}
.allset{background:#e9f4e4;color:#25652f;border-radius:12px;padding:.7rem 1rem;font-weight:600}
a.card.live{display:block;text-decoration:none;color:#fff;background:var(--green)}
.up{padding:.8rem 0;border-top:1px solid #f0ebe2}.up:first-of-type{border-top:0}
.up-t{font-weight:700;font-size:1.05rem}
.cal-wrap{display:grid;grid-template-columns:1fr;gap:1rem}
@media (min-width:560px){.cal-wrap{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}}
.cal{width:100%;border-collapse:collapse;table-layout:fixed;text-align:center;font-size:.85rem}
.cal caption{font-weight:700;padding-bottom:.3rem;text-align:left}
.cal th{font-weight:600;color:#7a7468;padding:.15rem 0;border:0}
.cal td{padding:.3rem 0;border:0}
.cal td.has{background:var(--green);color:#fff;font-weight:700;border-radius:999px}
.cal td.today:not(.has){outline:2px solid var(--leaf);border-radius:999px}
.weather{display:flex;gap:.6rem}
.weather .wd{flex:1;background:var(--sand);border-radius:12px;padding:.6rem;text-align:center}
.weather .wd.wet{background:#e3effa}
.empty{color:#6b766f;text-align:center;padding:1.2rem}
.switch{display:flex;gap:.8rem;align-items:flex-start;padding:.8rem 0;border-bottom:1px solid #f0ebe2}
.switch .txt{flex:1}
.switch .meta{font-size:.82rem;color:#6b766f}
.toggle{position:relative;width:54px;height:32px;flex:none}
.toggle input{opacity:0;width:0;height:0}
.toggle span{position:absolute;inset:0;background:#cfc8bb;border-radius:999px;transition:.15s;cursor:pointer}
.toggle span:before{content:"";position:absolute;width:26px;height:26px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.15s;box-shadow:0 1px 2px rgba(0,0,0,.2)}
.toggle input:checked+span{background:var(--green)}
.toggle input:checked+span:before{transform:translateX(22px)}
.toggle input:disabled+span{opacity:.55;cursor:not-allowed}
.route-full{position:fixed;inset:0;background:var(--green);color:#fff;display:flex;flex-direction:column;z-index:100}
.route-full .stop{flex:1;padding:1.2rem;display:flex;flex-direction:column;gap:.8rem;overflow:auto}
.route-full .btn{border:none}
.btn.big{white-space:normal;text-align:center;line-height:1.25}
.leaflet-control-layers-toggle{background-image:none!important;display:flex!important;align-items:center;justify-content:center;font-size:22px;text-decoration:none}
.leaflet-control-layers-toggle::after{content:"\\1F5FA\\FE0F"}
.gg-pin span{display:block;width:24px;height:24px;border-radius:50% 50% 50% 0;background:var(--green,#1f5f3a);border:3px solid #fff;transform:rotate(-45deg);box-shadow:0 1px 4px rgba(0,0,0,.4)}
.route-full a{color:#fff}
.hide-phone{display:none}
@media (min-width:700px){.hide-phone{display:initial}.hide-wide{display:none}}
.right{text-align:right}
.mt0{margin-top:0}.mb0{margin-bottom:0}
details summary{cursor:pointer;font-weight:600}
.leaflet-container{font:inherit}
.offline-note{position:fixed;left:50%;transform:translateX(-50%);bottom:76px;background:#1d2521;color:#fff;padding:.5rem .9rem;border-radius:999px;font-size:.85rem;z-index:90;display:none}
@media print{.top,.side,.tabs-bottom,.demo,.no-print{display:none!important}main{padding:0}body{background:#fff}}
`;
