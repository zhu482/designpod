import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,expect,it,vi} from "vitest";
import {LoomInspirationService} from "./inspiration-service.js";

const roots:string[]=[];
function service(){
  const dir=mkdtempSync(join(tmpdir(),"loom-original-"));
  roots.push(dir);
  return new LoomInspirationService(dir,{dailyReportThumbnails:false});
}
afterEach(()=>{
  vi.restoreAllMocks();
  for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});
});

it("never returns a cached fallback thumbnail in place of an available original",async()=>{
  const gallery=service();
  const original=Buffer.from("original");
  const thumb={body:Buffer.from("thumb"),contentType:"image/jpeg"};
  vi.spyOn(gallery.thumbProxy,"getCached").mockImplementation(async url=>url.endsWith("/small")?thumb:null);
  const fetch=vi.spyOn(gallery,"fetchOriginalImage").mockResolvedValue({base64:original.toString("base64"),contentType:"image/jpeg"});
  const options={url:"https://example.invalid/large",fallbackUrl:"https://example.invalid/small"};
  expect((await gallery.getOriginalImageBuffer(options)).body).toEqual(original);
  fetch.mockRejectedValue(new Error("offline"));
  expect((await gallery.getOriginalImageBuffer(options)).body).toEqual(thumb.body);
});

it("retries the original after temporary fallback without poisoning the full-size cache",async()=>{
  const gallery=service();
  const thumb={body:Buffer.from("thumb"),contentType:"image/jpeg"};
  const original={...thumb,body:Buffer.from("original")};
  vi.spyOn(gallery.jimengThumbs,"getCached").mockResolvedValue(thumb);
  const fetch=vi.spyOn(gallery.jimeng,"image").mockRejectedValueOnce(new Error("offline")).mockResolvedValue(original);
  const input={url:"https://example.invalid/photo",itemId:"789"};
  expect((await gallery.getOriginalImageBuffer(input)).body).toEqual(thumb.body);
  expect((await gallery.getOriginalImageBuffer(input)).body).toEqual(original.body);
  expect((await gallery.getOriginalImageBuffer(input)).body).toEqual(original.body);
  expect(fetch).toHaveBeenCalledTimes(2);
});
