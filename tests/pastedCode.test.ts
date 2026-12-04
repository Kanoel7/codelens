import { describe, it, expect } from 'vitest';
import { parsePastedCode } from '../apps/web/src/pastedCode';

describe('code pasted from an IDE', () => {
  it('reads class, method and language from an Unreal C++ definition', () => {
    const result = parsePastedCode('void UShopWidget::UpdateButtonState()\r\n{\r\n\tShopButton->SetIsEnabled(true);\r\n}\r\n');
    expect(result).toEqual({ className: 'UShopWidget', title: 'UShopWidget::UpdateButtonState()', language: 'cpp', code: 'void UShopWidget::UpdateButtonState()\n{\n    ShopButton->SetIsEnabled(true);\n}' });
  });
  it('handles constructors with initializer lists, destructors and signatures over several lines', () => {
    expect(parsePastedCode('AMarket::AMarket(const FObjectInitializer& Init)\n    : Super(Init)\n{\n}')).toMatchObject({ className: 'AMarket', title: 'AMarket::AMarket()' });
    expect(parsePastedCode('AMarket::~AMarket()\n{\n}')).toMatchObject({ className: 'AMarket', title: 'AMarket::~AMarket()' });
    expect(parsePastedCode('bool UShop::CanBuy(\n    int32 Price,\n    bool bForce) const\n{\n    return true;\n}')).toMatchObject({ className: 'UShop', title: 'UShop::CanBuy()' });
  });
  it('skips comments, macros and templates before the declaration', () => {
    expect(parsePastedCode('// Opens the shop\nUFUNCTION(BlueprintCallable)\nvoid UShop::Open()\n{\n}')).toMatchObject({ className: 'UShop', title: 'UShop::Open()' });
    expect(parsePastedCode('template <typename T>\nT* UShop::Find() const\n{\n    return nullptr;\n}')).toMatchObject({ title: 'UShop::Find()' });
  });
  it('leaves the class empty when the text does not name it', () => {
    expect(parsePastedCode('public async Task<int> LoadAsync(string path)\n{\n    var text = await File.ReadAllTextAsync(path);\n    return text.Length;\n}')).toEqual(expect.objectContaining({ className: '', title: 'LoadAsync()', language: 'csharp' }));
    expect(parsePastedCode('def load(self, path):\n    return open(path)\n\nx = 1;')).toMatchObject({ className: '', title: 'load()', language: 'python' });
    expect(parsePastedCode('export const load = async (path: string) => {\n  console.log(path);\n};')).toMatchObject({ title: 'load()', language: 'typescript' });
  });
  it('reads a type declaration as its class', () => {
    expect(parsePastedCode('class SHOP_API UShopSubsystem : public UGameInstanceSubsystem\n{\n    GENERATED_BODY()\n};')).toMatchObject({ className: 'UShopSubsystem', title: 'UShopSubsystem', language: 'cpp' });
  });
  it('removes the margin, also when the selection started at the first token', () => {
    expect(parsePastedCode('    void A::F()\n    {\n        G();\n    }')?.code).toBe('void A::F()\n{\n    G();\n}');
    expect(parsePastedCode('void A::F()\n    {\n        G();\n    }')?.code).toBe('void A::F()\n{\n    G();\n}');
  });
  it('keeps code that has no signature as a card without a title', () => {
    expect(parsePastedCode('if (bReady)\n{\n    Start();\n}')).toMatchObject({ className: '', title: '' });
    expect(parsePastedCode('DoWork();\nDoMore();')).toMatchObject({ title: '' });
    expect(parsePastedCode('Total = Make(1);\nUse(Total);')).toMatchObject({ title: '' });
    expect(parsePastedCode('this->Run();')).toMatchObject({ title: '' });
  });
  it('ignores text that is not code', () => {
    expect(parsePastedCode('UpdateButtonState')).toBeNull();
    expect(parsePastedCode('Просто текст\nв две строки')).toBeNull();
    expect(parsePastedCode('   \n ')).toBeNull();
    expect(parsePastedCode(`{${'x'.repeat(200_001)}}`)).toBeNull();
  });
});
