const { readZip, writeZip } = require("./zipStore");

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function groupShapeProps() {
  return `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
}

function slideXml(title, lines) {
  const paragraphs = [title, ...lines]
    .map((line) =>
      String(line)
        .split("\n")
        .map((part) => part.trim())
        .filter(Boolean)
    )
    .flat()
    .map(
      (line, index) =>
        `<a:p><a:r><a:rPr lang="en-US" sz="${index === 0 ? 3200 : 1600}" b="${index === 0 ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${index === 0 ? "0B1F3A" : "24343C"}"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${escapeXml(line)}</a:t></a:r></a:p>`
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${groupShapeProps()}
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Body"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="457200" y="365760"/><a:ext cx="8229600" cy="5943600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
      <p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"/><a:lstStyle/>${paragraphs}</p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

const TEMPLATE_SLIDES = [
  ["Ishyiga WhatsApp report", "{{COVER_RANGE}}", "Generated {{COVER_GENERATED}}"],
  ["Executive summary", "Customers {{EXEC_CUSTOMERS}}", "Conversations {{EXEC_CONVERSATIONS}}", "Messages {{EXEC_MESSAGES}}", "Satisfaction {{EXEC_SATISFACTION}}", "Tokens {{EXEC_TOKENS}}", "Busiest {{EXEC_BUSIEST}}"],
  ["Customer interaction", "Unique {{CUST_UNIQUE}}", "Returning {{CUST_RETURNING}}", "Frequent {{CUST_FREQUENT}}"],
  ["FAQs", "{{FAQ_SUMMARY}}"],
  ["Activity", "Busiest day {{ACTIVITY_BUSIEST_DAY}}", "Busiest hour {{ACTIVITY_BUSIEST_HOUR}}", "Daily activity", "{{ACTIVITY_DAILY}}"],
  ["Satisfaction", "Score {{SAT_PERCENT}}", "Ratings {{SAT_RATINGS}}", "Unanswered requests {{SAT_UNANSWERED}}"],
  ["Developer activity", "{{DEV_SUMMARY}}"],
  ["System activity", "Errors {{SYS_ERRORS}}", "Updates {{SYS_UPDATES}}"],
  ["OpenAI token usage", "Recorded by this assistant", "Calls {{TOKENS_CALLS}}", "Input tokens {{TOKENS_INPUT}}", "Output tokens {{TOKENS_OUTPUT}}", "Total tokens {{TOKENS_TOTAL}}", "Cached input tokens {{TOKENS_CACHED}}", "By source", "{{TOKENS_BY_SOURCE}}", "OpenAI account usage", "Calls {{TOKENS_ACCOUNT_CALLS}}", "Input tokens {{TOKENS_ACCOUNT_INPUT}}", "Output tokens {{TOKENS_ACCOUNT_OUTPUT}}", "Total tokens {{TOKENS_ACCOUNT_TOTAL}}"],
  ["Recent timeline", "{{TIMELINE}}"],
  ["Conclusion and recommendations", "{{CONCLUSION}}"],
];

function contentTypes(slideCount) {
  const overrides = Array.from({ length: slideCount }, (_, index) => {
    const number = index + 1;
    return `<Override PartName="/ppt/slides/slide${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
  ${overrides}
</Types>`;
}

function presentationXml(slideCount) {
  const ids = Array.from({ length: slideCount }, (_, index) => {
    return `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${ids}</p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000" type="screen4x3"/>
  <p:notesSz cx="6858000" cy="9144000"/>
  <p:defaultTextStyle>
    <a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr>
  </p:defaultTextStyle>
</p:presentation>`;
}

function presentationRels(slideCount) {
  const slides = Array.from({ length: slideCount }, (_, index) => {
    return `<Relationship Id="rId${index + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${slides}
</Relationships>`;
}

function buildTemplatePptx() {
  const files = [
    { name: "[Content_Types].xml", data: contentTypes(TEMPLATE_SLIDES.length) },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    { name: "ppt/presentation.xml", data: presentationXml(TEMPLATE_SLIDES.length) },
    { name: "ppt/_rels/presentation.xml.rels", data: presentationRels(TEMPLATE_SLIDES.length) },
    {
      name: "ppt/slideMasters/slideMaster1.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="F4F7F8"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${groupShapeProps()}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr algn="l"><a:defRPr sz="1600"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr algn="l"><a:defRPr sz="1600"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`,
    },
    {
      name: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`,
    },
    {
      name: "ppt/slideLayouts/slideLayout1.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>${groupShapeProps()}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    },
    {
      name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    },
    {
      name: "ppt/theme/theme1.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Ishyiga">
  <a:themeElements>
    <a:clrScheme name="Ishyiga">
      <a:dk1><a:srgbClr val="0B1F3A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="24343C"/></a:dk2>
      <a:lt2><a:srgbClr val="F4F7F8"/></a:lt2>
      <a:accent1><a:srgbClr val="0F766E"/></a:accent1>
      <a:accent2><a:srgbClr val="C4A35A"/></a:accent2>
      <a:accent3><a:srgbClr val="3D9D8F"/></a:accent3>
      <a:accent4><a:srgbClr val="122846"/></a:accent4>
      <a:accent5><a:srgbClr val="D6B15A"/></a:accent5>
      <a:accent6><a:srgbClr val="1A6B7A"/></a:accent6>
      <a:hlink><a:srgbClr val="0F766E"/></a:hlink>
      <a:folHlink><a:srgbClr val="C4A35A"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Ishyiga">
      <a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Ishyiga">
      <a:fillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:fillStyleLst>
      <a:lnStyleLst>
        <a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
        <a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
        <a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
      </a:lnStyleLst>
      <a:effectStyleLst>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
        <a:effectStyle><a:effectLst/></a:effectStyle>
      </a:effectStyleLst>
      <a:bgFillStyleLst>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
        <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
      </a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
  <a:objectDefaults/>
  <a:extraClrSchemeLst/>
</a:theme>`,
    },
    {
      name: "docProps/core.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Ishyiga analytics report</dc:title><dc:creator>Ishyiga Assistant</dc:creator></cp:coreProperties>`,
    },
    {
      name: "docProps/app.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Ishyiga Assistant</Application></Properties>`,
    },
  ];

  TEMPLATE_SLIDES.forEach((lines, index) => {
    const number = index + 1;
    files.push({
      name: `ppt/slides/slide${number}.xml`,
      data: slideXml(lines[0], lines.slice(1)),
    });
    files.push({
      name: `ppt/slides/_rels/slide${number}.xml.rels`,
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
    });
  });

  return writeZip(files);
}

function fillPptxTemplate(templateBuffer, values) {
  const files = readZip(templateBuffer);
  const filled = files.map((file) => {
    if (!file.name.endsWith(".xml")) {
      return file;
    }
    let text = file.data.toString("utf8");
    for (const [key, value] of Object.entries(values)) {
      text = text.split(`{{${key}}}`).join(escapeXml(value));
    }
    return { name: file.name, data: Buffer.from(text) };
  });
  return writeZip(filled);
}

function pptxText(buffer) {
  return readZip(buffer)
    .filter((file) => file.name.startsWith("ppt/slides/slide") && file.name.endsWith(".xml"))
    .map((file) => file.data.toString("utf8").replace(/<[^>]+>/g, " "))
    .join("\n");
}

module.exports = {
  TEMPLATE_SLIDES,
  buildTemplatePptx,
  fillPptxTemplate,
  pptxText,
  escapeXml,
};
