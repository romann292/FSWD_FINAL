// npm run evaluate [-- --station=Gul | --zone=W]
const { archive } = require("../dist/archive");
const pick = (n) =>
  process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=")[1];
console.log(JSON.stringify(archive(pick("station"), pick("zone")), null, 2));
