const U=[
[156,"builderman","builderman@example.com","Admin",1,"2006-01-04","2026-11-05 19:02","Website","OBC","OK",1,48210,"US"],
[1001,"jdoe123","jdoe@example.com","User",0,"2020-03-14","2026-10-30 08:12","Studio","BC","OK",1,350,"US"],
[1002,"maria_s","maria@example.com","User",1,"2021-07-02","2026-11-05 18:40","Game: Obby Tower","NBC","OK",1,25,"BR"],
[1003,"spambot9","spam9@example.net","User",0,"2026-10-01","2026-10-02 03:00","Website","NBC","Banned",1,0,"RU"],
[1004,"TurboKid2010","turbokid@example.com","User",1,"2019-05-21","2026-11-05 17:55","Game: Space Racers","TBC","Warned",1,1200,"CA"],
[1005,"lucas_br","lucas@example.com","User",0,"2022-01-09","2026-11-01 21:20","Website","BC","OK",1,90,"BR"],
[1006,"xX_Slayer_Xx","slayer@example.com","User",1,"2018-11-30","2026-11-05 20:01","Game: Zombie Siege","OBC","Under Review",1,4300,"UK"],
[1007,"Ana.Lima","ana.lima@example.com","User",0,"2023-04-17","2026-10-28 10:05","Website","NBC","OK",0,10,"BR"],
[1008,"free_robux_now","scam@example.org","User",0,"2026-10-25","2026-10-26 02:44","Website","NBC","Banned",1,0,"--"],
[1009,"ModSarah","sarah.mod@example.com","Moderator",1,"2015-02-11","2026-11-05 19:58","Website","OBC","OK",1,9100,"US"],
[1010,"PixelPedro","pedro@example.com","User",0,"2021-12-25","2026-11-04 15:30","Studio","BC","OK",1,640,"PT"],
[1011,"cat_lover77","cats@example.com","User",1,"2020-09-09","2026-11-05 19:40","Game: Cat Cafe","NBC","OK",1,75,"US"]];
const PT=["Warn","Ban 1 Day","Ban 3 Days","Ban 7 Days","Ban 14 Days","Ban Forever","Delete Account","Ban Content Only"];
const PUN=[[501,1003,"Ban Forever","ModSarah",1009,"2026-10-02","Never","Spam bot"],
[502,1004,"Warn","ModSarah",1009,"2026-10-20","2026-10-21","Inappropriate talk in chat"],
[503,1008,"Ban Forever","builderman",156,"2026-10-26","Never","Scam / free robux"],
[504,1006,"Ban 3 Days","ModSarah",1009,"2026-09-12","2026-09-15","Harassment"],
[505,1006,"Warn","builderman",156,"2026-08-01","2026-08-02","Swearing"],
[506,1004,"Ban 1 Day","ModSarah",1009,"2026-07-14","2026-07-15","Link posted"]];
const NOTES={1001:["2026-10-30 · ModSarah — Pediu ajuda com senha, resolvido.","2026-06-02 · builderman — Conta verificada por e-mail."],1006:["2026-11-05 · ModSarah — Várias denúncias de assédio, em revisão."],1004:["2026-10-20 · ModSarah — Advertência por chat."]};
const REP=[[9001,1001,"Privacy","UserStatus","i guess i cant use windows 7 for roblox wont let me change my password im so bleepin mad","Pending"],
[9002,1006,"Harassment","Chat","you are so bad uninstall the game noob nobody likes you","Pending"],
[9003,1004,"Swear","ForumPost","this game is s**t and the devs are idiots","Pending"],
[9004,1008,"Scam","UserStatus","GET FREE ROBUX at bit.ly/xxxx no survey!!!","Reviewed"],
[9005,1007,"Personal Info","Message","meu telefone é (11) 90000-0000 me liga","Pending"],
[9006,1011,"Bad Image","Decal","[imagem removida]","Pending"]];
const AS=[[7001,"Cool Hat","Hat",1010,"2026-11-02","Approved"],[7002,"Red Shirt","Shirt",1005,"2026-11-03","Pending"],[7003,"Funny Face","Decal",1011,"2026-11-05","Declined"],[7004,"Epic Song","Audio",1002,"2026-11-04","Approved"],[7005,"Tower Mesh","Mesh",1010,"2026-10-29","Approved"],[7006,"Spooky Pants","Pants",1006,"2026-10-31","Pending"],[7007,"Obby Tower","Place",1002,"2026-09-01","Approved"],[7008,"Zombie Siege","Place",1006,"2026-08-15","Approved"]];
const PAY=[[3001,1001,"Builders Club 1 month","$5.95","Paid","2026-10-01"],[3002,1004,"Robux 1,200","$14.99","Paid","2026-10-18"],[3003,1006,"Outrageous BC 12 months","$99.95","Paid","2026-05-11"],[3004,1010,"Robux 400","$4.99","Refunded","2026-09-20"],[3005,1005,"Builders Club 1 month","$5.95","Failed","2026-11-01"]];
const CHEAT=[[1006,"Speed hack","Zombie Siege","2026-11-04","High"],[1006,"Teleport","Zombie Siege","2026-11-03","Medium"],[1004,"Fly","Space Racers","2026-10-19","Low"]];
const ADMIN_PAGES=[["users-find.html","Find Users"],["users-useradmin.html","User Admin"],["users-moderateuser.html","Moderate User"],["reports.html","Abuse Reports"],["punishments.html","Punishments"],["assets.html","Assets"],["payments.html","Payments"],["user.html","User (actions)"],["test.html","Test"],["changetheme.html","Change Theme"]];
const $=(s,r=document)=>r.querySelector(s);
const qs=new URLSearchParams(location.search);
const uid=+qs.get("ID")||1001;
const user=id=>U.find(u=>u[0]==id)||U[1];
const tbl=(h,rows,empty="Sem dados.")=>`<table class="grid"><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr>${rows.length?rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tr>`).join(""):`<tr><td class="empty" colspan="${h.length}">${empty}</td></tr>`}</table>`;
const ulink=id=>`<a href="users-useradmin.html?ID=${id}">${user(id)[1]}</a>`;
const cb=v=>`<input type="checkbox" disabled ${v?"checked":""}>`;
// sidebar
function layout(cur,title){
 const nav=ADMIN_PAGES.map(([f,t])=>`<li class="sub"><a href="${f}" ${f==cur?'class="cur"':''}>${t}</a></li>`).join("");
 const onl=U.filter(u=>u[4]).length;
 document.body.insertAdjacentHTML("afterbegin",`<div id="sidebar"><div class="logo"><a href="index.html"><img src="assets/roblox.png" alt=""></a></div>
 <div class="dash"><b>Dashboard</b><table><tr><td>Online</td><td>${(onl*1342).toLocaleString()}</td></tr><tr><td>Reports pendentes</td><td>${REP.filter(r=>r[5]=="Pending").length}</td></tr><tr><td>Assets p/ revisar</td><td>${AS.filter(a=>a[5]=="Pending").length}</td></tr><tr><td>Banidos hoje</td><td>2</td></tr><tr><td>Servidores</td><td>APP7 ✔</td></tr></table></div>
 <ul class="tree"><li class="parent"><a href="index.html" ${cur=="index.html"?'class="cur"':''}>Admin</a></li>${nav}</ul></div>`);
 document.title=title+" – Roblox Admin (offline)";
}
