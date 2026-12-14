// Original illustrated imaging lab, rendered once when entering the welcome scene.
export function labStudio() {
  const canvas = document.createElement('canvas');
  canvas.className = 'lab-panorama';
  canvas.width = 1600;
  canvas.height = 900;
  canvas.setAttribute('aria-hidden','true');
  const g = canvas.getContext('2d');
  const rect = (x,y,w,h,color) => { g.fillStyle=color; g.fillRect(x,y,w,h); };
  const line = (x,y,a,b,color,width=1) => {
    g.strokeStyle=color; g.lineWidth=width; g.beginPath();g.moveTo(x,y);g.lineTo(a,b);g.stroke();
  };
  const wall = g.createLinearGradient(0,0,1400,850);
  wall.addColorStop(0,'#92b8c0');wall.addColorStop(.48,'#dae7df');wall.addColorStop(1,'#72959b');
  rect(0,0,1600,900,wall);
  for(let x=60;x<1600;x+=184)line(x,0,x,680,'#75929755',2);
  rect(0,130,400,406,'#506c78');
  for(let i=0;i<3;i++){
    rect(i*137,139,128,386,'#b7dddf');
    for(let j=0;j<4;j++)rect(i*137+j*34,365+(j%3)*24,29,160,'#8fb2bd');
  }
  rect(0,373,400,5,'#577783');rect(0,530,405,10,'#d5e5df');
  // Instrument display: a sampled signal and its frequency bands.
  rect(982,182,445,242,'#3b5962');rect(991,191,427,222,'#173842');
  for(let x=1010;x<1400;x+=24)line(x,210,x,395,'#33525a');
  for(let y=210;y<395;y+=24)line(1010,y,1398,y,'#33525a');
  for(let x=0;x<380;x+=3){
    const signal=t=>270+Math.sin(t*.09)*Math.cos(t*.023)*30;
    line(1014+x,signal(x),1017+x,signal(x+3),'#7fe9cc',2);
  }
  for(let i=0;i<52;i++){const h=8+39*Math.abs(Math.sin(i*.31)*Math.cos(i*.14));rect(1016+i*7,390-h,4,h,'#65a6b2');}
  rect(0,653,1600,247,'#607f84');
  for(let x=0;x<1600;x+=225){rect(x+4,672,216,179,'#799396');rect(x+85,690,48,4,'#445f66');}
  rect(0,632,1600,20,'#cbd8cf');rect(0,652,1600,9,'#385865');
  for(const x of [175,1205]){
    rect(x+75,591,14,37,'#536d75');rect(x+46,626,73,5,'#38545d');
    rect(x,481,171,112,'#304a55');rect(x+6,487,159,97,'#21434b');
    for(let i=0;i<7;i++)rect(x+19,501+i*10,28+((i*37)%100),3,i%3?'#6ba2ae':'#a2d9bb');
  }
  rect(1450,466,102,164,'#405a64');
  for(let i=0;i<6;i++){rect(1457,477+i*24,88,17,'#233f49');rect(1464,483+i*24,5,4,'#7de0b2');}
  return canvas;
}
