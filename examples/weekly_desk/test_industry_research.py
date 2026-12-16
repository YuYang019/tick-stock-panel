from examples.weekly_desk.backend import industries


def test_route_by_business_and_allow_multiple_hypotheses():
    for label, key in [
        ("铜矿采选", "base"),
        ("铜加工", "fabrication"),
        ("黄金", "gold"),
        ("锂矿", "lithium"),
        ("创新药", "drug"),
        ("医疗器械", "device"),
        ("医疗服务", "hospital"),
        ("CXO", "cxo"),
        ("中药", "tcm"),
        ("保险", "insurance"),
        ("国有大型银行", "bank"),
        ("光芯片", "photon"),
        ("光模块", "optics"),
        ("覆铜板", "ccl"),
        ("存储芯片", "memory"),
        ("半导体设备", "semi_tool"),
    ]:
        assert industries.match(dict(l3_name=label))[0] == key
    assert industries.match({}) == ["general"]
    assert "lithium" not in industries.match(dict(l3_name="锂电池"))
    assert industries.match(dict(l3_name="银行"), ["人工智能"])[0] == "bank"
    assert "pcb" in industries.match(dict(l3_name="金属制品"), ["PCB"])
    assert industries.match(dict(l3_name="锂"), ["储能"])[0] == "lithium"
    assert industries.match(
        dict(l3_name="国有大型银行Ⅲ"), ["参股保险", "互联网金融"]
    ) == ["bank"]
    assert (
        industries.match(dict(l3_name="金属制品", l1_name="机械设备"), ["PCB"])[0]
        == "pcb"
    )
    assert industries.match(dict(l2_name="半导体"), ["光通信模块"])[0] == "photon"
    assert (
        industries.match(dict(l3_name="其他小金属"), ["氟化工概念", "锂矿概念"])[0]
        == "lithium"
    )
    assert len(industries.CATALOG) >= 40
    for key, item in industries.CATALOG.items():
        assert key.isidentifier() and all(item.values())
