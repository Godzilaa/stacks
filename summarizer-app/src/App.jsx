import { useMemo, useState } from "react";
import { request } from "@stacks/connect";
import {
  Cl,
  cvToValue,
  fetchCallReadOnlyFunction,
  principalCV,
} from "@stacks/transactions";
import { STACKS_TESTNET } from "@stacks/network";

const CONTRACT_ADDRESS =
  import.meta.env.VITE_CONTRACT_ADDRESS || "ST1BGT2TRGSPED2YSGNC80S1G0W0EBC29H07643XS";
const CONTRACT_NAME = import.meta.env.VITE_CONTRACT_NAME || "summarizer";
const CONTRACT_ID = `${CONTRACT_ADDRESS}.${CONTRACT_NAME}`;

const network = STACKS_TESTNET;

function extractStxAddress(response) {
  if (!response) return null;

  // Current @stacks/connect format: { addresses: [{ address, publicKey, ... }, ...] }
  if (Array.isArray(response.addresses)) {
    const stxEntry = response.addresses.find((entry) =>
      typeof entry?.address === "string" && entry.address.startsWith("S")
    );
    if (stxEntry?.address) return stxEntry.address;
  }

  // Legacy/local-storage format: { addresses: { stx: [{ address }], btc: [...] } }
  const legacyAddress = response?.addresses?.stx?.[0]?.address;
  if (typeof legacyAddress === "string" && legacyAddress.startsWith("S")) {
    return legacyAddress;
  }

  return null;
}

function extractTxId(txResponse) {
  return (
    txResponse?.txid ||
    txResponse?.txId ||
    txResponse?.result?.txid ||
    txResponse?.result?.txId ||
    null
  );
}

function App() {
  const [walletAddress, setWalletAddress] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [summary, setSummary] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [credits, setCredits] = useState(null);
  const [status, setStatus] = useState("Connect wallet to start.");
  const [busy, setBusy] = useState(false);

  const shortAddress = useMemo(() => {
    if (!walletAddress) return "Not connected";
    return `${walletAddress.slice(0, 8)}...${walletAddress.slice(-6)}`;
  }, [walletAddress]);

  const creditsDisplay = useMemo(() => {
    if (credits === null || credits === undefined) return "-";
    return String(credits);
  }, [credits]);

  async function resolveWalletAddress() {
    if (walletAddress) return walletAddress;

    let response = await request("getAddresses", { network: "testnet" });
    let address = extractStxAddress(response);

    if (!address) {
      response = await request("stx_getAddresses", { network: "testnet" });
      address = extractStxAddress(response);
    }

    if (address) {
      setWalletAddress(address);
      return address;
    }

    return null;
  }

  async function connectWallet() {
    setBusy(true);
    try {
      let response = await request({ forceWalletSelect: true }, "getAddresses", {
        network: "testnet",
      });
      let address = extractStxAddress(response);

      // Some providers expose STX accounts via this method.
      if (!address) {
        response = await request({ forceWalletSelect: true }, "stx_getAddresses", {
          network: "testnet",
        });
        address = extractStxAddress(response);
      }

      if (!address) {
        setStatus("No STX address returned by wallet.");
      } else {
        setWalletAddress(address);
        setStatus(`Connected: ${address}`);
      }
    } catch (error) {
      setStatus(`Wallet connection failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function callContract(functionName, functionArgs) {
    setBusy(true);
    try {
      const tx = await request("stx_callContract", {
        contract: CONTRACT_ID,
        functionName,
        functionArgs,
        network: "testnet",
      });
      setStatus(`Submitted ${functionName}: ${JSON.stringify(tx, null, 2)}`);
      return tx;
    } catch (error) {
      setStatus(`${functionName} failed: ${String(error)}`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function waitForTxConfirmation(txid, maxAttempts = 30) {
    for (let i = 0; i < maxAttempts; i += 1) {
      const response = await fetch(`https://api.testnet.hiro.so/extended/v1/tx/${txid}`);
      if (response.ok) {
        const tx = await response.json();
        if (tx.tx_status === "success") return true;
        if (tx.tx_status === "abort_by_response" || tx.tx_status === "abort_by_post_condition") {
          throw new Error(`Transaction failed with status: ${tx.tx_status}`);
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 4000));
    }

    return false;
  }

  async function handlePay() {
    const amount = Number(payAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setStatus("Enter a valid amount for pay-for-service.");
      return;
    }

    const tx = await callContract("pay-for-service", [Cl.uint(amount)]);
    const txid = extractTxId(tx);
    if (!txid) return;

    setStatus(`Payment submitted (${txid}). Waiting for confirmation to refresh credits...`);
    try {
      const confirmed = await waitForTxConfirmation(txid);
      if (confirmed) {
        await refreshCredits();
      } else {
        setStatus("Transaction is still pending. Please click Refresh My Credits shortly.");
      }
    } catch (error) {
      setStatus(`Transaction failed before credit refresh: ${String(error)}`);
    }
  }

  async function refreshCredits() {
    let activeAddress = walletAddress;
    if (!activeAddress) {
      activeAddress = await resolveWalletAddress();
    }

    if (!activeAddress) {
      setStatus("Connect wallet before checking credits.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetchCallReadOnlyFunction({
        contractAddress: CONTRACT_ADDRESS,
        contractName: CONTRACT_NAME,
        functionName: "get-credits",
        functionArgs: [principalCV(activeAddress)],
        senderAddress: activeAddress,
        network,
      });
      const value = cvToValue(response);
      const normalized =
        typeof value === "bigint"
          ? value.toString()
          : typeof value === "number"
            ? String(value)
            : String(value ?? "0");
      setCredits(normalized);
      setStatus(`Credits refreshed: ${normalized}`);
    } catch (error) {
      setStatus(`get-credits failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSummarize() {
    if (!walletAddress) {
      setStatus("Connect wallet before summarizing.");
      return;
    }
    if (!sourceText.trim()) {
      setStatus("Enter text to summarize.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: sourceText,
          userPrincipal: walletAddress,
        }),
      });

      const rawBody = await response.text();
      let payload = {};
      if (rawBody && rawBody.trim().length > 0) {
        try {
          payload = JSON.parse(rawBody);
        } catch {
          payload = { error: rawBody };
        }
      }

      if (!response.ok) {
        setStatus(
          `Summarize failed (${response.status}). ${payload.error || "Backend returned an empty/non-JSON response. Check if npm run server is running on port 3000."}`
        );
        return;
      }

      setSummary(payload.summary || "");

      const consumeTx = await request("stx_callContract", {
        contract: CONTRACT_ID,
        functionName: "consume-credits",
        functionArgs: [Cl.uint(1)],
        network: "testnet",
      });

      await refreshCredits();
      setStatus(
        `Summary generated and 1 credit consumed. consume-credits tx: ${JSON.stringify(consumeTx, null, 2)}`
      );
    } catch (error) {
      setStatus(`Summarize failed: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="orb orb-a" />
      <div className="orb orb-b" />

      <main className="panel">
        <header className="hero">
          <p className="eyebrow">Stacks Paid API</p>
          <h1>Summarizer App</h1>
          <p className="lede">
            Wallet-connected client for <code>{CONTRACT_ID}</code>
          </p>
        </header>

        <section className="wallet card">
          <h2>Wallet</h2>
          <p>Connected address: {shortAddress}</p>
          <button disabled={busy} onClick={connectWallet}>Connect Wallet</button>
          <button className="ghost" disabled={busy} onClick={refreshCredits}>
            Refresh My Credits
          </button>
          <p className="credits">Current credits: {creditsDisplay}</p>
        </section>

        <section className="card">
          <h2>Summarize Text (Credit-Gated)</h2>
          <p className="lede" style={{ marginTop: 0 }}>
            Flow: pay credits once, then each summarize call consumes 1 credit automatically.
          </p>
          <label>Input Text</label>
          <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="Paste article or notes here..."
            rows={7}
          />
          <button disabled={busy} onClick={handleSummarize}>Summarize via API</button>
          <label>Summary</label>
          <textarea value={summary} readOnly rows={6} placeholder="Summary will appear here..." />
        </section>

        <section className="grid">
          <article className="card">
            <h2>Pay For Service</h2>
            <label>Amount</label>
            <input
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              placeholder="100"
              type="number"
              min="1"
            />
            <button disabled={busy} onClick={handlePay}>Submit pay-for-service</button>
          </article>
        </section>

        <section className="status card">
          <h2>Result</h2>
          <pre>{status}</pre>
        </section>
      </main>
    </div>
  );
}

export default App;
