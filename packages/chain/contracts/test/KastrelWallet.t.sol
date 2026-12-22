// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPoolManager, PoolKey} from "../IPoolManager.sol";
import {KastrelWallet} from "../KastrelWallet.sol";
import {KastrelWalletFactory} from "../KastrelWalletFactory.sol";
import {Base, Vm} from "./Base.sol";
import {ContractOwner, EvilToken, MockERC20, MockPoolManager, PlainAccount, StipendSender} from "./Mocks.sol";

contract KastrelWalletTest is Base {
    uint256 internal constant OWNER_KEY = 0xA11CE;
    address internal owner;
    address internal agent = address(0xA6E47);
    address internal stranger = address(0xBAD);
    address internal guardian = address(this);

    MockPoolManager internal pm;
    MockPoolManager internal launch;
    MockERC20 internal kastr;
    KastrelWalletFactory internal factory;
    KastrelWallet internal wallet;
    PoolKey internal pool;

    bytes32 internal constant NATIVE_RECEIVED = keccak256("NativeReceived(address,uint256)");
    bytes32 internal constant SWAPPED = keccak256("Swapped(address,address,address,uint256,uint256)");

    function setUp() public {
        owner = vm.addr(OWNER_KEY);
        pm = new MockPoolManager();
        launch = new MockPoolManager();
        kastr = new MockERC20();
        factory = new KastrelWalletFactory(IPoolManager(address(pm)), IPoolManager(address(launch)), guardian);
        wallet = KastrelWallet(payable(factory.create(owner)));
        // HYPE (native, currency0) against KASTR, as the launchpad pools on Elysium are laid out
        pool = PoolKey({currency0: address(0), currency1: address(kastr), fee: 0, tickSpacing: 200, hooks: address(0x8680)});
        vm.deal(address(wallet), 10 ether);
        kastr.mint(address(wallet), 1000 ether);
        vm.deal(address(pm), 1000 ether);
        kastr.mint(address(pm), 100_000 ether);
        vm.warp(30 days);
    }

    function _agentOn(uint128 hypeCap) internal {
        vm.prank(owner);
        wallet.setOperator(agent);
        vm.prank(owner);
        wallet.setPool(address(pm), pool, true);
        vm.prank(owner);
        wallet.setCap(address(0), hypeCap);
    }

    // ---- deposits

    function test_factory_creates_one_wallet_per_owner_at_the_predicted_address() public {
        eq(address(wallet), factory.predict(owner), "predicted address");
        eq(wallet.owner(), owner, "owner");
        eq(address(wallet.factory()), address(factory), "factory");
        vm.expectRevert(KastrelWalletFactory.AlreadyCreated.selector);
        factory.create(owner);
    }

    function test_every_wallet_has_the_same_creation_code() public {
        bytes32 hash = keccak256(abi.encodePacked(bytes1(0xff), address(factory), bytes32(uint256(uint160(stranger))), keccak256(type(KastrelWallet).creationCode)));
        ok(factory.walletCodeHash() == keccak256(type(KastrelWallet).creationCode), "code hash");
        eq(factory.create(stranger), address(uint160(uint256(hash))), "worked out from the owner alone");
        (address making, IPoolManager a, IPoolManager b) = factory.setup();
        eq(making, address(0), "nothing is being created now");
        eq(address(wallet.poolManager()), address(a), "first manager");
        eq(address(wallet.launchPoolManager()), address(b), "second manager");
    }

    function test_native_deposit_emits_the_event_the_indexer_credits() public {
        vm.deal(stranger, 1 ether);
        vm.recordLogs();
        vm.prank(stranger);
        (bool sent,) = address(wallet).call{value: 1 ether}("");
        ok(sent, "deposit failed");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        eq(logs.length, 1, "one log");
        ok(logs[0].topics[0] == NATIVE_RECEIVED, "NativeReceived");
        eq(address(uint160(uint256(logs[0].topics[1]))), stranger, "from");
        eq(abi.decode(logs[0].data, (uint256)), 1 ether, "amount");
    }

    function test_a_transfer_with_its_2300_gas_still_lands() public {
        StipendSender s = new StipendSender();
        vm.deal(address(this), 1 ether);
        s.pay{value: 1 ether}(payable(address(wallet)));
        eq(address(wallet).balance, 11 ether, "balance after stipend send");
    }

    // ---- owner

    function test_owner_withdraws_native_and_tokens_anywhere() public {
        vm.prank(owner);
        wallet.withdraw(address(0), stranger, 2 ether);
        eq(stranger.balance, 2 ether, "native out");
        vm.prank(owner);
        wallet.withdraw(address(kastr), stranger, 5 ether);
        eq(kastr.balanceOf(stranger), 5 ether, "token out");
    }

    function test_withdrawing_to_the_wallet_itself_is_refused() public {
        vm.prank(owner);
        vm.expectRevert(KastrelWallet.SelfTransfer.selector);
        wallet.withdraw(address(0), address(wallet), 1 ether);
    }

    function test_a_withdrawal_of_a_token_with_no_code_fails_instead_of_passing() public {
        vm.prank(owner);
        vm.expectRevert(KastrelWallet.TransferFailed.selector);
        wallet.withdraw(address(0xdead), stranger, 1);
    }

    function test_nobody_but_the_owner_moves_funds_or_changes_settings() public {
        _agentOn(1 ether);
        address[2] memory others = [agent, stranger];
        for (uint256 i; i < others.length; i++) {
            vm.prank(others[i]);
            vm.expectRevert(KastrelWallet.NotOwner.selector);
            wallet.withdraw(address(0), others[i], 1 ether);
            vm.prank(others[i]);
            vm.expectRevert(KastrelWallet.NotOwner.selector);
            wallet.setCap(address(0), type(uint128).max);
            vm.prank(others[i]);
            vm.expectRevert(KastrelWallet.NotOwner.selector);
            wallet.setOperator(others[i]);
            vm.prank(others[i]);
            vm.expectRevert(KastrelWallet.NotOwner.selector);
            wallet.setPool(address(pm), pool, true);
        }
    }

    // ---- operator swaps

    function test_the_agent_cannot_swap_until_the_owner_sets_a_cap() public {
        vm.prank(owner);
        wallet.setOperator(agent);
        vm.prank(owner);
        wallet.setPool(address(pm), pool, true);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KastrelWallet.OverDailyCap.selector, 0));
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
    }

    function test_the_agent_swaps_inside_the_cap_and_the_output_stays_in_the_wallet() public {
        _agentOn(3 ether);
        pm.setRate(50e18); // 1 HYPE = 50 KASTR
        vm.prank(agent);
        uint256 out = wallet.swap(address(pm), pool, true, 2 ether, 99 ether, block.timestamp);
        eq(out, 100 ether, "amount out");
        eq(address(wallet).balance, 8 ether, "HYPE left");
        eq(kastr.balanceOf(address(wallet)), 1100 ether, "KASTR in the wallet");
        eq(wallet.capLeft(address(0)), 1 ether, "cap left");
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KastrelWallet.OverDailyCap.selector, 1 ether));
        wallet.swap(address(pm), pool, true, 2 ether, 1, block.timestamp);
    }

    function test_the_cap_starts_again_each_utc_day() public {
        _agentOn(1 ether);
        vm.prank(agent);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        eq(wallet.capLeft(address(0)), 0, "spent today");
        vm.warp(31 days);
        eq(wallet.capLeft(address(0)), 1 ether, "fresh day");
        vm.prank(agent);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
    }

    function test_swap_proceeds_in_native_are_not_read_as_a_deposit() public {
        _agentOn(0);
        vm.prank(owner);
        wallet.setCap(address(kastr), 100 ether);
        vm.recordLogs();
        vm.prank(agent);
        wallet.swap(address(pm), pool, false, 100 ether, 1 ether, block.timestamp); // KASTR to HYPE at 1:1
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            ok(!(logs[i].emitter == address(wallet) && logs[i].topics[0] == NATIVE_RECEIVED), "proceeds counted as a deposit");
        }
        eq(address(wallet).balance, 110 ether, "HYPE received");
    }

    function test_native_sent_during_a_swap_is_counted_once() public {
        pm.setDonation(1 ether);
        vm.recordLogs();
        vm.prank(owner);
        wallet.swap(address(pm), pool, false, 100 ether, 1 ether, block.timestamp);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 booked;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter != address(wallet)) continue;
            if (logs[i].topics[0] == NATIVE_RECEIVED) booked += abi.decode(logs[i].data, (uint256));
            if (logs[i].topics[0] == SWAPPED) {
                (, uint256 out) = abi.decode(logs[i].data, (uint256, uint256));
                booked += out;
            }
        }
        eq(booked, address(wallet).balance - 10 ether, "the events add up to what arrived");
    }

    function test_native_sales_work_after_a_hook_left_a_token_synced() public {
        pm.setLeftSynced(address(kastr));
        vm.prank(owner);
        eq(wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp), 1 ether, "amount out");
    }

    function test_a_swap_that_arrives_too_late_does_nothing() public {
        _agentOn(1 ether);
        uint256 deadline = block.timestamp + 10 minutes;
        vm.warp(deadline + 1);
        vm.prank(owner);
        vm.expectRevert(KastrelWallet.Expired.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, deadline);
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.Expired.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, deadline);
        vm.warp(deadline);
        vm.prank(owner);
        wallet.swap(address(pm), pool, true, 1 ether, 1, deadline);
    }

    function test_the_agent_only_uses_pools_the_owner_approved() public {
        _agentOn(1 ether);
        PoolKey memory other = PoolKey({currency0: address(0), currency1: address(kastr), fee: 0, tickSpacing: 200, hooks: address(0xE111)});
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.PoolNotAllowed.selector);
        wallet.swap(address(pm), other, true, 1 ether, 1, block.timestamp);
        vm.prank(owner);
        wallet.setPool(address(pm), pool, false);
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.PoolNotAllowed.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
    }

    function test_a_bad_fill_reverts_on_the_minimum_output() public {
        _agentOn(1 ether);
        pm.setSkim(0.5e18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KastrelWallet.InsufficientOutput.selector, 0.5 ether, 0.9 ether));
        wallet.swap(address(pm), pool, true, 1 ether, 0.9 ether, block.timestamp);
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.ZeroAmount.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 0, block.timestamp);
    }

    function test_strangers_and_removed_agents_cannot_swap() public {
        _agentOn(1 ether);
        vm.prank(stranger);
        vm.expectRevert(KastrelWallet.NotOperator.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        vm.prank(owner);
        wallet.setOperator(address(0));
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.NotOperator.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
    }

    function test_the_guardian_pauses_agents_but_never_the_owner() public {
        _agentOn(1 ether);
        factory.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.OperatorsPaused.selector);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        vm.prank(owner);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        vm.prank(owner);
        wallet.withdraw(address(0), owner, 1 ether);
        vm.prank(stranger);
        vm.expectRevert(KastrelWalletFactory.NotGuardian.selector);
        factory.setPaused(false);
    }

    function test_the_callback_only_runs_inside_the_wallets_own_swap() public {
        vm.prank(address(pm));
        vm.expectRevert(KastrelWallet.NotPoolManager.selector);
        wallet.unlockCallback(abi.encode(pool, true, uint128(1 ether)));
        vm.prank(stranger);
        vm.expectRevert(KastrelWallet.NotPoolManager.selector);
        wallet.unlockCallback(abi.encode(pool, true, uint128(1 ether)));
    }

    function test_the_second_pool_manager_works_and_needs_its_own_approval() public {
        _agentOn(2 ether);
        vm.deal(address(launch), 10 ether);
        kastr.mint(address(launch), 100 ether);
        // the same pool key on the other manager is another pool
        vm.prank(agent);
        vm.expectRevert(KastrelWallet.PoolNotAllowed.selector);
        wallet.swap(address(launch), pool, true, 1 ether, 1, block.timestamp);
        vm.prank(owner);
        wallet.setPool(address(launch), pool, true);
        vm.prank(agent);
        eq(wallet.swap(address(launch), pool, true, 1 ether, 1, block.timestamp), 1 ether, "amount out");
        eq(address(launch).balance, 11 ether, "paid to the second manager");
    }

    function test_no_other_contract_can_pose_as_a_pool_manager() public {
        MockPoolManager fake = new MockPoolManager();
        vm.prank(owner);
        vm.expectRevert(KastrelWallet.UnknownPoolManager.selector);
        wallet.setPool(address(fake), pool, true);
        vm.prank(owner);
        vm.expectRevert(KastrelWallet.UnknownPoolManager.selector);
        wallet.swap(address(fake), pool, true, 1 ether, 1, block.timestamp);
    }

    // ---- relayed owner actions

    function _signed(bytes memory data, uint256 deadline, uint256 key) internal view returns (bytes memory) {
        bytes32 digest = wallet.relayDigest(data, wallet.nonce(), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_a_signed_withdrawal_runs_once_from_any_sender() public {
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), owner, 3 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.prank(stranger);
        wallet.relay(data, deadline, sig);
        eq(owner.balance, 3 ether, "withdrawn by signature");
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, sig);
    }

    function test_a_direct_call_cancels_every_signature_still_waiting() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory pay = abi.encodeCall(KastrelWallet.withdraw, (address(0), stranger, 4 ether));
        bytes memory paySig = _signed(pay, deadline, OWNER_KEY);
        vm.prank(owner);
        wallet.withdraw(address(0), stranger, 4 ether);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(pay, deadline, paySig);
        eq(stranger.balance, 4 ether, "paid once");

        bytes memory enable = abi.encodeCall(KastrelWallet.setOperator, (agent));
        bytes memory enableSig = _signed(enable, deadline, OWNER_KEY);
        vm.prank(owner);
        wallet.setOperator(address(0));
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(enable, deadline, enableSig);
        eq(wallet.operator(), address(0), "a removed agent stays removed");

        // the owner's own swap cancels too
        paySig = _signed(pay, deadline, OWNER_KEY);
        vm.prank(owner);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(pay, deadline, paySig);
    }

    function test_the_agent_cannot_cancel_what_the_owner_signed() public {
        _agentOn(1 ether);
        uint256 deadline = block.timestamp + 1 days;
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), owner, 3 ether));
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.prank(agent);
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        wallet.relay(data, deadline, sig);
        eq(owner.balance, 3 ether, "withdrawn");
    }

    function test_an_owner_with_eip7702_code_still_signs_with_its_key() public {
        PlainAccount code = new PlainAccount();
        vm.etch(owner, abi.encodePacked(hex"ef0100", address(code)));
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), stranger, 2 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory foreign = _signed(data, deadline, 0xB0B);
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, foreign);
        wallet.relay(data, deadline, sig);
        eq(stranger.balance, 2 ether, "withdrawn by signature");
    }

    function test_relay_refuses_late_or_foreign_signatures() public {
        bytes memory data = abi.encodeCall(KastrelWallet.setOperator, (stranger));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory foreign = _signed(data, deadline, 0xB0B);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, foreign);
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.warp(deadline + 1);
        vm.expectRevert(KastrelWallet.Expired.selector);
        wallet.relay(data, deadline, sig);
        eq(wallet.operator(), address(0), "operator unchanged");
    }

    // ---- attacks

    function test_a_pool_that_takes_more_than_the_amount_in_is_reverted() public {
        _agentOn(1 ether);
        pm.setExtra(0.1 ether);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(KastrelWallet.SpentTooMuch.selector, 1.1 ether, 1 ether));
        wallet.swap(address(pm), pool, true, 1 ether, 1, block.timestamp);
        eq(address(wallet).balance, 10 ether, "nothing left the wallet");
        eq(wallet.capLeft(address(0)), 1 ether, "the cap is not used up by a failed swap");
    }

    function test_a_token_that_calls_back_cannot_start_a_second_swap() public {
        EvilToken evil = new EvilToken();
        PoolKey memory key = PoolKey({currency0: address(0), currency1: address(evil), fee: 0, tickSpacing: 200, hooks: address(0)});
        evil.mint(address(wallet), 100 ether);
        // the worst case: the token itself is the operator
        vm.prank(owner);
        wallet.setOperator(address(evil));
        vm.prank(owner);
        wallet.setPool(address(pm), key, true);
        vm.prank(owner);
        wallet.setCap(address(evil), 10 ether);
        evil.arm(wallet, address(pm), key);
        vm.prank(address(evil));
        wallet.swap(address(pm), key, false, 1 ether, 1, block.timestamp);
        ok(evil.tried(), "the token called back");
        ok(evil.why() == KastrelWallet.Reentrancy.selector, "refused as reentrancy");
        eq(wallet.capLeft(address(evil)), 9 ether, "one swap counted");
    }

    function test_the_malleable_twin_of_a_signature_is_refused() public {
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), owner, 1 ether));
        uint256 deadline = block.timestamp + 1 hours;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(OWNER_KEY, wallet.relayDigest(data, 0, deadline));
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory twin = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        wallet.relay(data, deadline, twin);
    }

    function test_a_signature_for_one_wallet_is_worthless_on_another() public {
        address other = vm.addr(0xB0B);
        KastrelWallet second = KastrelWallet(payable(factory.create(other)));
        bytes memory data = abi.encodeCall(KastrelWallet.setOperator, (stranger));
        uint256 deadline = block.timestamp + 1 hours;
        ok(second.relayDigest(data, 0, deadline) != wallet.relayDigest(data, 0, deadline), "the digest names the wallet");
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        second.relay(data, deadline, sig);
    }

    function test_a_relayed_call_that_fails_does_not_use_up_the_nonce() public {
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), owner, 99 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _signed(data, deadline, OWNER_KEY);
        vm.expectRevert(KastrelWallet.TransferFailed.selector);
        wallet.relay(data, deadline, sig);
        eq(wallet.nonce(), 0, "nonce");
        eq(address(wallet).balance, 10 ether, "balance");
    }

    function test_an_owner_that_is_a_contract_signs_with_erc1271() public {
        ContractOwner safe = new ContractOwner(owner);
        KastrelWallet w = KastrelWallet(payable(factory.create(address(safe))));
        vm.deal(address(w), 5 ether);
        bytes memory data = abi.encodeCall(KastrelWallet.withdraw, (address(0), stranger, 1 ether));
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = w.relayDigest(data, 0, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xB0B, digest);
        vm.expectRevert(KastrelWallet.BadSignature.selector);
        w.relay(data, deadline, abi.encodePacked(r, s, v));
        (v, r, s) = vm.sign(OWNER_KEY, digest);
        w.relay(data, deadline, abi.encodePacked(r, s, v));
        eq(stranger.balance, 1 ether, "withdrawn by the contract owner's signature");
    }

    function test_the_owner_swaps_in_any_pool_without_a_cap() public {
        PoolKey memory other = PoolKey({currency0: address(0), currency1: address(kastr), fee: 3000, tickSpacing: 60, hooks: address(0)});
        vm.prank(owner);
        eq(wallet.swap(address(pm), other, true, 4 ether, 1, block.timestamp), 4 ether, "amount out");
    }

    function test_only_the_guardian_hands_the_role_on() public {
        vm.prank(stranger);
        vm.expectRevert(KastrelWalletFactory.NotGuardian.selector);
        factory.setGuardian(stranger);
        vm.expectRevert(KastrelWalletFactory.ZeroAddress.selector);
        factory.setGuardian(address(0));
        factory.setGuardian(stranger);
        vm.expectRevert(KastrelWalletFactory.NotGuardian.selector);
        factory.setPaused(true);
        vm.prank(stranger);
        factory.setPaused(true);
        ok(factory.paused(), "paused by the new guardian");
    }

    receive() external payable {}
}
