export const valley = `<svg class="valley" aria-hidden="true" viewBox="0 0 1600 620" width="1600" height="620" xmlns="http://www.w3.org/2000/svg">
<defs>
  <linearGradient id="sun" x2="0" y2="1"><stop stop-color="var(--sun)"/><stop offset="1" stop-color="var(--orange)"/></linearGradient>
  <radialGradient id="glow"><stop offset=".47" stop-color="var(--sun)" stop-opacity=".4"/><stop offset="1" stop-color="var(--sun)" stop-opacity="0"/></radialGradient>
  <linearGradient id="lake" x2="0" y2="1"><stop stop-color="var(--water)"/><stop offset="1" stop-color="var(--river)"/></linearGradient>
  <path id="fir" d="M0 0-5-1-4-11-18-8-12-17-15-17-8-27-13-25-8-34-11-33-6-42-8-41 0-66 7-43 5-44 12-33 8-35 14-24 9-26 16-16 12-18 20-8 3-11 4 0Z"/>
  <g id="grove"><use href="#fir"/><use href="#fir" transform="translate(19 4) scale(.72)"/><use href="#fir" transform="translate(33 2) scale(1.25)"/><use href="#fir" transform="translate(56 4) scale(.84)"/><use href="#fir" transform="translate(74 3) scale(.64)"/></g>
  <g id="flock" fill="none" stroke="var(--foreground)" stroke-linecap="round" stroke-width="2.6"><path d="M0 0q12-3 19 6 2-10 16-14M49-21q9-1 14 6 3-8 11-9M65 16q8-3 14 4 2-7 11-9"/></g>
  <g id="balloon">
    <path fill="var(--canopy)" d="M-8 0C-16-14-44-34-44-59A44 42 0 0 1 44-59C44-34 16-14 8 0Z"/>
    <path fill="var(--silk)" d="M-5 0C-12-23-27-37-27-61Q-26-96 0-101 26-96 27-61C27-37 12-23 5 0Z"/>
    <path fill="var(--canopy)" d="M-2 0Q-18-88 0-101 18-88 2 0Z"/>
    <path fill="var(--pine)" d="M-8 0H8L6 4H-6ZM-6 10H6L5 17H-5Z"/><path d="M-6 3-4 11M6 3 4 11" stroke="var(--pine)"/>
  </g>
</defs>
<g class="float"><use href="#balloon" transform="translate(1300 177) scale(1.13)"/><use href="#balloon" transform="translate(331 181) scale(.57)"/></g>
<use class="birds" href="#flock" transform="translate(410 177)"/><use class="birds2" href="#flock" transform="translate(1123 279) scale(-.65 .65)"/>
<circle cx="800" cy="400" r="210" fill="url(#glow)"/><circle cx="800" cy="400" r="100" fill="url(#sun)"/>
<path fill="var(--mist)" d="M0 250 127 227 219 279 247 271 378 319 470 306 592 358 624 356 734 403 831 422 932 378 1011 354 1064 358 1212 293 1253 295 1410 224 1520 242 1600 176V620H0Z"/>
<path fill="var(--far)" d="M0 143 122 186 234 289 290 310 365 361 443 353 548 390 632 396 719 417 807 461 952 415 1061 395 1120 365 1152 371 1242 333 1344 319 1470 229 1600 203V620H0Z"/>
<path fill="var(--ridge)" d="M0 239Q110 252 176 326L298 371 397 416 510 438 592 427 776 462H938Q1026 403 1137 407T1328 364L1403 328 1500 315 1600 265V620H0Z"/>
<path fill="url(#lake)" d="M0 457H1600V620H0Z"/>
<path fill="var(--sun)" opacity=".85" d="M692 458H891L827 463 868 468 767 472 911 479 802 485 844 489 726 496 828 503 764 508 936 523 680 526 797 515 720 504 769 498 659 496 797 481 711 472 780 467Z"/>
<path fill="none" stroke="var(--water)" stroke-width="3" stroke-linecap="round" d="M470 476h188m-66 8h119m275 0h179m-228 7h84m-513 40h291m150 15h235m-205-16h60m-339 24h167"/>
<path fill="var(--woods)" d="M0 320Q127 301 284 413L440 433Q505 458 664 470L566 478H0ZM1600 284 1456 334 1333 413 1218 428 1128 460 976 474 1109 482H1600Z"/>
<g fill="var(--woods)"><use href="#grove" transform="translate(30 340) scale(2)"/>
<use href="#grove" transform="translate(183 392) scale(1.3)"/>
<use href="#grove" transform="translate(282 429) scale(1.15)"/>
<use href="#grove" transform="translate(376 434) scale(0.7)"/>
<use href="#grove" transform="translate(421 441) scale(0.64)"/>
<use href="#grove" transform="translate(463 458) scale(0.53)"/>
<use href="#grove" transform="translate(508 458) scale(0.4)"/>
<use href="#grove" transform="translate(545 465) scale(0.3)"/>
<use href="#grove" transform="translate(1090 473) scale(0.41)"/>
<use href="#grove" transform="translate(1120 465) scale(0.5)"/>
<use href="#grove" transform="translate(1163 459) scale(0.66)"/>
<use href="#grove" transform="translate(1210 439) scale(0.88)"/>
<use href="#grove" transform="translate(1270 432) scale(1)"/>
<use href="#grove" transform="translate(1340 418) scale(1.5)"/>
<use href="#grove" transform="translate(1430 376) scale(1.9)"/></g>
<g fill="var(--pine)">
<path d="M0 377Q238 425 379 487L537 520 438 545H0ZM1600 362 1423 420 1268 471 1172 484 1068 511 1179 524H1600Z"/>
<use href="#grove" transform="translate(65 453) scale(2.7)"/><use href="#grove" transform="translate(269 491) scale(1.5)"/><use href="#grove" transform="translate(1265 484) scale(1.45)"/><use href="#grove" transform="translate(1428 424) scale(2.5)"/>
</g>
<g transform="translate(875 497)"><path fill="var(--silk)" d="M0 0V-48L-27 0ZM4-34V0H22Z"/><path fill="var(--pine)" d="M-31 3H27L18 11H-23Z"/></g>
<g fill="var(--front)"><path d="M0 397Q224 467 376 544T840 590Q998 596 1258 521T1600 404V620H0Z"/>
<use href="#grove" transform="translate(1 530) scale(4.3)"/><use href="#grove" transform="translate(302 589) scale(2.2)"/><use href="#grove" transform="translate(1188 575) scale(2.4)"/><use href="#grove" transform="translate(1370 516) scale(4.4)"/>
</g></svg>`;
