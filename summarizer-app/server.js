import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import { STACKS_TESTNET } from "@stacks/network";
import {
  cvToValue,
  fetchCallReadOnlyFunction,
  principalCV,
} from "@stacks/transactions";

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 3000);

const CONTRACT_ADDRESS =
  process.env.CONTRACT_ADDRESS || "ST1BGT2TRGSPED2YSGNC80S1G0W0EBC29H07643XS";
const CONTRACT_NAME = process.env.CONTRACT_NAME || "summarizer";
const NETWORK = STACKS_TESTNET;

const REQUIRED_CREDITS = Number(process.env.REQUIRED_CREDITS || 1);
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || "openrouter/auto";

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.send({ ok: true, contract: `${CONTRACT_ADDRESS}.${CONTRACT_NAME}` });
});

app.post("/api/summarize", async (req, res) => {
  try {
    const { text, userPrincipal } = req.body ?? {};

    if (!text || typeof text !== "string") {
      return res.status(400).send({ error: "text is required" });
    }

    if (!userPrincipal || typeof userPrincipal !== "string") {
      return res.status(400).send({ error: "userPrincipal is required" });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return res.status(500).send({ error: "OPENROUTER_API_KEY is not configured" });
    }

    const credits = await getCredits(userPrincipal);

    if (credits < REQUIRED_CREDITS) {
      return res.status(402).send({
        error: "Not enough credits",
        requiredCredits: REQUIRED_CREDITS,
        currentCredits: credits,
        action: "Call contract function consume-credits only after buying credits with pay-for-service.",
      });
    }

    const orResponse = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      },
      body: JSON.stringify({
        model: OPENROUTER_MODEL,
        messages: [
          {
            role: "system",
            content: "You are a concise summarizer. Return a clear summary with no preamble.",
          },
          {
            role: "user",
            content: `Summarize the following text:\n\n${text}`,
          },
        ],
        reasoning: {
          enabled: true,
        },
      }),
    });

    const orPayload = await orResponse.json();
    if (!orResponse.ok) {
      const details = orPayload?.error?.message || orPayload?.error || "OpenRouter request failed";
      return res.status(502).json({ error: `OpenRouter error: ${details}` });
    }

    const summary = orPayload?.choices?.[0]?.message?.content?.trim() || "";

    return res.send({
      summary,
      billedCredits: REQUIRED_CREDITS,
      currentCredits: credits,
      contract: `${CONTRACT_ADDRESS}.${CONTRACT_NAME}`,
      note: "This endpoint verifies credits on-chain. Deduction should be executed by calling consume-credits from the user wallet.",
    });
  } catch (error) {
    console.error("summarize error", error);
    return res.status(500).send({ error: "Internal server error" });
  }
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

app.use((err, _req, res, _next) => {
  console.error("unhandled api error", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "Unhandled server error" });
});

async function getCredits(userPrincipal) {
  const response = await fetchCallReadOnlyFunction({
    contractAddress: CONTRACT_ADDRESS,
    contractName: CONTRACT_NAME,
    functionName: "get-credits",
    functionArgs: [principalCV(userPrincipal)],
    senderAddress: userPrincipal,
    network: NETWORK,
  });

  const rawValue = cvToValue(response);
  if (typeof rawValue === "bigint") return Number(rawValue);
  if (typeof rawValue === "number") return rawValue;
  const parsed = Number(rawValue);
  if (Number.isFinite(parsed)) return parsed;
  throw new Error(`Unable to parse credits value: ${String(rawValue)}`);
}

app.listen(port, () => {
  console.log(`Summarizer API listening on http://localhost:${port}`);
});
