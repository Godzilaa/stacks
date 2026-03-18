import { Cl } from "@stacks/transactions";
import { describe, expect, it } from "vitest";

const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const user = accounts.get("wallet_1")!;
const other = accounts.get("wallet_2")!;

describe("summarizer paid API", () => {
    it("records purchased credits", () => {
        const pay = simnet.callPublicFn("summarizer", "pay-for-service", [Cl.uint(100)], user);
        expect(pay.result).toBeOk(Cl.bool(true));

        const credits = simnet.callReadOnlyFn("summarizer", "get-credits", [Cl.standardPrincipal(user)], user);
        expect(credits.result).toBeUint(100);
    });

    it("rejects zero purchase", () => {
        const pay = simnet.callPublicFn("summarizer", "pay-for-service", [Cl.uint(0)], user);
        expect(pay.result).toBeErr(Cl.uint(1000));
    });

    it("consumes credits and updates totals", () => {
        simnet.callPublicFn("summarizer", "pay-for-service", [Cl.uint(250)], user);

        const consume = simnet.callPublicFn("summarizer", "consume-credits", [Cl.uint(90)], user);
        expect(consume.result).toBeOk(Cl.bool(true));

        const credits = simnet.callReadOnlyFn("summarizer", "get-credits", [Cl.standardPrincipal(user)], user);
        expect(credits.result).toBeUint(160);

        const totals = simnet.callReadOnlyFn("summarizer", "get-totals", [], user);
        expect(totals.result).toBeTuple({
            sold: Cl.uint(250),
            consumed: Cl.uint(90),
            outstanding: Cl.uint(160),
        });
    });

    it("rejects over-consumption", () => {
        simnet.callPublicFn("summarizer", "pay-for-service", [Cl.uint(20)], user);
        const consume = simnet.callPublicFn("summarizer", "consume-credits", [Cl.uint(21)], user);
        expect(consume.result).toBeErr(Cl.uint(1001));
    });

    it("allows only owner to grant credits", () => {
        const fail = simnet.callPublicFn(
            "summarizer",
            "grant-credits",
            [Cl.standardPrincipal(other), Cl.uint(10)],
            user
        );
        expect(fail.result).toBeErr(Cl.uint(1002));

        const ok = simnet.callPublicFn(
            "summarizer",
            "grant-credits",
            [Cl.standardPrincipal(other), Cl.uint(10)],
            deployer
        );
        expect(ok.result).toBeOk(Cl.bool(true));
    });
});
