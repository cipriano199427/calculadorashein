import React, { useState, useEffect, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, addDoc, query, onSnapshot, orderBy, serverTimestamp, getDocs, updateDoc, doc, where } from 'firebase/firestore';

// Tabela de frete com base no peso
const FREIGHT_TABLE = [
  { maxWeight: 0.3, cost: 4 },
  { maxWeight: 0.5, cost: 5 },
  { maxWeight: 1, cost: 5 },
  { maxWeight: 2, cost: 5 },
  { maxWeight: 5, cost: 15 },
  { maxWeight: 9, cost: 32 },
  { maxWeight: 13, cost: 63 },
  { maxWeight: 17, cost: 73 },
  { maxWeight: 23, cost: 89 },
  { maxWeight: 30, cost: 106 }, // Assumindo que 30kg é o limite superior
];

// Função para calcular o custo do frete com base no peso
const getFreightCost = (weight) => {
  if (weight <= 0) return 0;
  for (const range of FREIGHT_TABLE) {
    if (weight <= range.maxWeight) {
      return range.cost;
    }
  }
  // Se o peso for maior que o máximo na tabela, retorna o custo do último item
  return FREIGHT_TABLE[FREIGHT_TABLE.length - 1].cost;
};

// Componente principal da aplicação
const App = () => {
  const [products, setProducts] = useState([]); // Estado para armazenar os produtos da planilha
  const [savedProducts, setSavedProducts] = useState([]); // Estado para armazenar produtos salvos no Firestore
  const [showModal, setShowModal] = useState(false); // Estado para controlar a visibilidade do modal
  const [modalMessage, setModalMessage] = useState(''); // Mensagem do modal
  const [isXLSXLoaded, setIsXLSXLoaded] = useState(false); // Novo estado para verificar o carregamento da biblioteca XLSX
  const [db, setDb] = useState(null); // Instância do Firestore
  const [auth, setAuth] = useState(null); // Instância do Auth
  const [userId, setUserId] = useState(null); // ID do usuário logado
  const [isAuthReady, setIsAuthReady] = useState(false); // Estado para indicar que a autenticação está pronta
  const [searchTerm, setSearchTerm] = useState(''); // Novo estado para o termo de pesquisa
  const [activeTab, setActiveTab] = useState('profitability'); // Novo estado para controlar a aba ativa ('profitability' ou 'ads')
  const modalTimerRef = useRef(null); // Ref para armazenar o ID do timer do modal

  const COMMISSION_RATE = 0.16; // Taxa de comissão do marketplace (16%)

  // 1. Carregamento Dinâmico da Biblioteca XLSX
  useEffect(() => {
    if (typeof window.XLSX !== 'undefined') {
      setIsXLSXLoaded(true);
      return;
    }

    const script = document.createElement('script');
    script.src = "https://unpkg.com/xlsx/dist/xlsx.full.min.js";
    script.async = true;
    script.onload = () => {
      setIsXLSXLoaded(true);
      console.log('XLSX library loaded successfully.');
    };
    script.onerror = () => {
      console.error('Failed to load XLSX library. Please check your network or CDN link.');
      displayModal('Não foi possível carregar a biblioteca XLSX. Tente recarregar a página.');
    };
    document.body.appendChild(script);

    return () => {
      document.body.removeChild(script);
    };
  }, []);

  // 2. Inicialização do Firebase e Autenticação
  useEffect(() => {
    const initializeFirebase = async () => {
      try {
        const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
        if (!firebaseConfig.apiKey) {
          console.warn("Firebase config not found. Firestore will not be available.");
          setIsAuthReady(true); // Permite que a UI carregue mesmo sem Firestore
          return;
        }

        const app = initializeApp(firebaseConfig);
        const firestoreDb = getFirestore(app);
        const firebaseAuth = getAuth(app);

        setDb(firestoreDb);
        setAuth(firebaseAuth);

        onAuthStateChanged(firebaseAuth, async (user) => {
          if (user) {
            setUserId(user.uid);
            setIsAuthReady(true);
            console.log("Firebase authenticated. User ID:", user.uid);
          } else {
            console.log("No user signed in. Signing in anonymously...");
            try {
              if (typeof __initial_auth_token !== 'undefined') {
                await signInWithCustomToken(firebaseAuth, __initial_auth_token);
              } else {
                await signInAnonymously(firebaseAuth);
              }
            } catch (authError) {
              console.error("Firebase Anonymous Auth failed:", authError);
              displayModal("Falha na autenticação. Não será possível salvar/carregar anúncios.");
              setIsAuthReady(true);
            }
          }
        });
      } catch (error) {
        console.error("Erro ao inicializar Firebase:", error);
        displayModal("Erro ao inicializar o sistema de salvamento de dados.");
        setIsAuthReady(true);
      }
    };

    initializeFirebase();
  }, []);

  // 3. Carregar produtos salvos do Firestore
  useEffect(() => {
    if (db && userId && isAuthReady) {
      console.log("Fetching saved products for user:", userId);
      // Coleção de anúncios: /artifacts/{appId}/users/{userId}/anuncios
      const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
      const q = query(collection(db, `artifacts/${appId}/users/${userId}/anuncios`), orderBy("savedAt", "desc"));

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const fetchedProducts = [];
        snapshot.forEach((doc) => {
          fetchedProducts.push({ id: doc.id, ...doc.data() });
        });
        setSavedProducts(fetchedProducts);
        console.log("Saved products fetched:", fetchedProducts.length);
      }, (error) => {
        console.error("Erro ao buscar anúncios salvos:", error);
        displayModal("Erro ao carregar seus anúncios salvos. Verifique as permissões do Firestore.");
      });

      return () => unsubscribe(); // Limpeza do listener
    }
  }, [db, userId, isAuthReady]); // Dependências: db, userId, e isAuthReady para garantir que estão prontos

  // Função para exibir o modal com uma mensagem
  const displayModal = (message) => {
    setModalMessage(message);
    setShowModal(true);
    // Limpa qualquer timer existente e define um novo
    if (modalTimerRef.current) {
      clearTimeout(modalTimerRef.current);
    }
    modalTimerRef.current = setTimeout(() => {
      closeModal();
    }, 3000); // Fecha o modal automaticamente após 3 segundos
  };

  // Função para fechar o modal
  const closeModal = () => {
    setShowModal(false);
    setModalMessage('');
    // Limpa o timer se o modal for fechado manualmente
    if (modalTimerRef.current) {
      clearTimeout(modalTimerRef.current);
      modalTimerRef.current = null;
    }
  };

  // Lidar com o upload do arquivo CSV/XLSX
  const handleFileUpload = (event) => {
    const file = event.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = e.target.result;
          let parsedData = [];
          let allHeaders = [];

          if (file.name.endsWith('.csv')) {
            const text = new TextDecoder('utf-8').decode(data);
            const lines = text.split('\n').filter(line => line.trim() !== '');
            if (lines.length < 2) {
              displayModal('O arquivo CSV está vazio ou não tem cabeçalho e dados.');
              return;
            }
            allHeaders = lines[0].split(',').map(header => header.trim().replace(/"/g, ''));
            for (let i = 1; i < lines.length; i++) {
              const values = lines[i].split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map(v => v.trim().replace(/"/g, ''));
              const rowObject = {};
              allHeaders.forEach((header, idx) => {
                rowObject[header] = values[idx] || '';
              });
              parsedData.push(rowObject);
            }
          } else if (file.name.endsWith('.xlsx')) {
            if (typeof window.XLSX === 'undefined') {
              displayModal('A biblioteca XLSX não está carregada. O upload de XLSX não funcionará.');
              console.error('XLSX library not loaded.');
              return;
            }
            const workbook = window.XLSX.read(data, { type: 'array' });
            const sheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const jsonData = window.XLSX.utils.sheet_to_json(worksheet, { header: 1 }); 

            if (jsonData.length === 0) {
              displayModal('O arquivo XLSX está vazio.');
              return;
            }
            allHeaders = jsonData[0].map(header => header.toString().trim());
            parsedData = jsonData.slice(1).map(row => {
              const rowObject = {};
              allHeaders.forEach((header, idx) => {
                rowObject[header] = row[idx] !== undefined ? row[idx] : '';
              });
              return rowObject;
            });

          } else {
            displayModal('Formato de arquivo não suportado. Por favor, faça o upload de um arquivo CSV ou XLSX.');
            return;
          }

          const newProducts = [];
          const requiredHeaders = [
            'nome do produto padrão(pt-br)',
            'Peso',
            'oferta especial(shein-br_BRL)', 
            'preço original(shein-br_BRL)',
            'SKU',
            'vendedorSKU', // Adicionada a coluna vendedorSKU
            'imagem detalhada1' // Adicionada a coluna da imagem
          ];

          const missingHeaders = requiredHeaders.filter(header => !allHeaders.some(h => h.toLowerCase() === header.toLowerCase()));
          if (missingHeaders.length > 0) {
            displayModal(`O arquivo deve conter as colunas: ${missingHeaders.join(', ')}. Por favor, verifique os nomes.`);
            return;
          }

          parsedData.forEach((rawProductData, i) => {
            const getField = (dataObj, possibleNames) => {
              for (const name of possibleNames) {
                const foundKey = Object.keys(dataObj).find(key => key.toLowerCase().trim() === name.toLowerCase().trim());
                if (foundKey) return dataObj[foundKey];
              }
              return undefined;
            };

            const productName = getField(rawProductData, ['nome do produto padrão(pt-br)', 'nome do produto padrão']);
            let rawWeightValue = getField(rawProductData, ['Peso', 'Peso (kg)']);
            let weightInKg;

            let weightString = String(rawWeightValue).toLowerCase().replace(/,/g, '.').trim();

            if (weightString.endsWith('g')) {
                weightInKg = parseFloat(weightString.replace('g', '')) / 1000;
            } else if (weightString.endsWith('kg')) {
                weightInKg = parseFloat(weightString.replace('kg', ''));
            } else {
                // Se nenhuma unidade for especificada, assume-se que o valor está em gramas e converte para kg
                weightInKg = parseFloat(weightString) / 1000;
            }

            let sellingPrice = parseFloat(getField(rawProductData, ['oferta especial(shein-br_BRL)', 'oferta especial']));
            
            if (isNaN(sellingPrice) || sellingPrice === 0) {
              sellingPrice = parseFloat(getField(rawProductData, ['preço original(shein-br_BRL)', 'preço original']));
            }

            const sku = getField(rawProductData, ['SKU']);
            const sellerSku = getField(rawProductData, ['vendedorSKU']); // Puxa o vendedorSKU
            const imageUrl = getField(rawProductData, ['imagem detalhada1']); // Puxa a URL da imagem

            if (isNaN(weightInKg) || isNaN(sellingPrice) || !productName || !sku) {
              console.warn(`Linha ${i + 2} ignorada devido a dados inválidos: ${JSON.stringify(rawProductData)}`);
              return;
            }

            newProducts.push({
              sku: sku,
              sellerSku: sellerSku, // Armazena o vendedorSKU
              name: productName,
              weight: weightInKg,
              originalPrice: sellingPrice,
              cost: '',
              marketplaceCommission: 0,
              freightCost: 0,
              finalPrice: 0,
              profit: 0,
              profitMargin: 0,
              imageUrl: imageUrl, // Armazena a URL da imagem
              allRawData: rawProductData
            });
          });
          setProducts(newProducts);
        } catch (error) {
          console.error("Erro ao processar o arquivo:", error);
          displayModal('Erro ao processar o arquivo. Certifique-se de que o formato está correto e que o separador de CSV é vírgula.');
        }
      };
      reader.readAsArrayBuffer(file);
    }
  };

  // Lidar com a mudança do custo do produto
  const handleCostChange = (index, value) => {
    const updatedProducts = [...products];
    updatedProducts[index].cost = value === '' ? '' : parseFloat(value);
    calculateProfit(updatedProducts[index]);
    setProducts(updatedProducts);
  };

  // Função para calcular o lucro
  const calculateProfit = (product) => {
    const sellingPrice = isNaN(parseFloat(product.originalPrice)) ? 0 : parseFloat(product.originalPrice);
    const weight = isNaN(parseFloat(product.weight)) ? 0 : parseFloat(product.weight);

    const effectiveCost = isNaN(parseFloat(product.cost)) ? 0 : parseFloat(product.cost);

    const marketplaceCommission = sellingPrice * COMMISSION_RATE;
    const freightCost = getFreightCost(weight);
    const finalPrice = sellingPrice - marketplaceCommission - freightCost;
    const profit = finalPrice - effectiveCost;
    const profitMargin = (sellingPrice > 0) ? (profit / sellingPrice) * 100 : 0;

    product.marketplaceCommission = marketplaceCommission;
    product.freightCost = freightCost;
    product.finalPrice = finalPrice;
    product.profit = profit;
    product.profitMargin = profitMargin;
  };

  // Recalcular o lucro para todos os produtos quando os produtos mudam
  useEffect(() => {
    const updatedProducts = products.map(product => {
      const newProduct = { ...product };
      calculateProfit(newProduct);
      return newProduct;
    });
    setProducts(updatedProducts);
  }, [products.length]);

  // Função para ordenar os produtos pela margem de lucro (menor para maior)
  const handleSortByProfit = () => {
    const sortedProducts = [...filteredProducts].sort((a, b) => a.profitMargin - b.profitMargin);
    // Para manter a filtragem aplicada, ordenamos a lista filtrada
    // Se você quiser que a ordenação seja na lista completa e depois filtrar,
    // a lógica precisaria ser invertida. Por agora, ordenamos o que está visível.
    setProducts(sortedProducts); // Atualiza o estado que controla a renderização
  };

  // Função para salvar ou atualizar um produto no Firestore
  const saveProductToFirestore = async (product) => {
    if (!db || !userId) {
      displayModal("Sistema de salvamento não disponível. Por favor, tente novamente ou verifique a conexão.");
      return;
    }

    try {
      const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
      const anunciosCollectionRef = collection(db, `artifacts/${appId}/users/${userId}/anuncios`);
      
      // Consulta para verificar se já existe um anúncio com a mesma SKU
      const q = query(anunciosCollectionRef, where("sku", "==", product.sku));
      const querySnapshot = await getDocs(q);

      const productDataToSave = {
        sku: product.sku,
        sellerSku: product.sellerSku, // Inclui o vendedorSKU nos dados a salvar
        name: product.name,
        sellingPrice: product.originalPrice,
        cost: product.cost,
        marketplaceCommission: product.marketplaceCommission,
        freightCost: product.freightCost,
        profit: product.profit,
        profitMargin: product.profitMargin,
        imageUrl: product.imageUrl,
        savedAt: serverTimestamp(), // Atualiza o timestamp para mostrar o mais recente
      };

      if (!querySnapshot.empty) {
        // Se o documento existe, atualiza o primeiro encontrado
        const docToUpdate = querySnapshot.docs[0];
        await updateDoc(doc(anunciosCollectionRef, docToUpdate.id), productDataToSave);
        displayModal(`"${product.name}" (SKU: ${product.sku}) atualizado com sucesso!`);
      } else {
        // Se o documento não existe, adiciona um novo
        await addDoc(anunciosCollectionRef, productDataToSave);
        displayModal(`"${product.name}" (SKU: ${product.sku}) salvo com sucesso!`);
      }
    } catch (error) {
      console.error("Erro ao salvar/atualizar produto no Firestore:", error);
      displayModal("Erro ao salvar/atualizar o anúncio. Verifique sua conexão e as regras do Firestore.");
    }
  };

  // Produtos filtrados com base no termo de pesquisa
  const filteredProducts = products.filter(product => {
    const lowerCaseSearchTerm = searchTerm.toLowerCase();
    return (
      (product.name && product.name.toLowerCase().includes(lowerCaseSearchTerm)) ||
      (product.sku && product.sku.toLowerCase().includes(lowerCaseSearchTerm)) ||
      (product.sellerSku && product.sellerSku.toLowerCase().includes(lowerCaseSearchTerm)) // Inclui pesquisa por vendedorSKU
    );
  });

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-500 to-indigo-600 text-white p-6 font-sans flex flex-col items-center">
      <div className="w-full max-w-4xl bg-white bg-opacity-10 backdrop-filter backdrop-blur-lg rounded-xl shadow-2xl p-8">
        <h1 className="text-4xl font-bold mb-8 text-center text-white drop-shadow-lg">
          📈 Calculadora de Lucratividade de Produtos
        </h1>

        {/* Menu de Navegação */}
        <div className="flex justify-center mb-8">
          <button
            onClick={() => setActiveTab('profitability')}
            className={`py-2 px-6 rounded-l-full text-lg font-bold transition-all duration-300 ${
              activeTab === 'profitability'
                ? 'bg-purple-700 text-white shadow-md'
                : 'bg-purple-600 hover:bg-purple-700 text-purple-200'
            }`}
          >
            Rentabilidade
          </button>
          <button
            onClick={() => setActiveTab('ads')}
            className={`py-2 px-6 rounded-r-full text-lg font-bold transition-all duration-300 ${
              activeTab === 'ads'
                ? 'bg-purple-700 text-white shadow-md'
                : 'bg-purple-600 hover:bg-purple-700 text-purple-200'
            }`}
            disabled={!isAuthReady} // Desativa a aba se o Firebase não estiver pronto
          >
            Meus Anúncios
          </button>
        </div>

        {/* Conteúdo da Aba Rentabilidade */}
        {activeTab === 'profitability' && (
          <>
            {/* Componente de upload de arquivo */}
            <div className="mb-8 p-6 bg-white bg-opacity-15 rounded-lg border border-white border-opacity-20 shadow-inner flex flex-col items-center">
              <label 
                htmlFor="file-upload" 
                className={`cursor-pointer font-bold py-3 px-6 rounded-full transition-all duration-300 ease-in-out shadow-lg ${
                  isXLSXLoaded && isAuthReady ? 'bg-purple-700 hover:bg-purple-800 text-white' : 'bg-gray-500 text-gray-300 cursor-not-allowed'
                }`}
              >
                {isXLSXLoaded && isAuthReady ? 'Upload da Planilha CSV/XLSX' : 'A carregar sistema...'}
              </label>
              <input
                id="file-upload"
                type="file"
                accept=".csv, .xlsx"
                onChange={handleFileUpload}
                className="hidden"
                disabled={!isXLSXLoaded || !isAuthReady}
              />
              <p className="mt-4 text-gray-200 text-sm text-center">
                Envie sua planilha de informações de produtos (CSV ou XLSX)
              </p>
              {!isAuthReady && (
                <p className="mt-2 text-yellow-300 text-sm">Aguardando inicialização do sistema de salvamento...</p>
              )}
            </div>

            {/* Informações de Comissão e Frete */}
            <div className="mb-8 p-6 bg-white bg-opacity-15 rounded-lg border border-white border-opacity-20 shadow-inner flex flex-col items-center">
              <h2 className="text-2xl font-semibold mb-4 text-white">Configurações de Custos</h2>
              <p className="text-lg text-gray-200 mb-4">
                **Taxa de Comissão do Marketplace:** <span className="font-bold text-green-300">{(COMMISSION_RATE * 100).toFixed(0)}%</span>
              </p>
              <h3 className="text-xl font-semibold mb-3 text-white">Tabela de Intermediação de Frete</h3>
              <table className="w-full max-w-xs text-left bg-purple-800 bg-opacity-50 rounded-lg overflow-hidden">
                <thead><tr className="bg-purple-900 bg-opacity-70"><th className="px-4 py-2 text-sm font-semibold">Faixa de Peso (kg)</th><th className="px-4 py-2 text-sm font-semibold">Custo (R$)</th></tr></thead>
                <tbody>{FREIGHT_TABLE.map((range, index) => (<tr key={index} className="border-t border-white border-opacity-10"><td className="px-4 py-2 text-sm text-gray-100">{index === 0 ? `Até ${range.maxWeight} kg` : `De ${FREIGHT_TABLE[index - 1].maxWeight} a ${range.maxWeight} kg`}</td><td className="px-4 py-2 text-sm text-gray-100">{range.cost.toFixed(2)}</td></tr>))}</tbody>
              </table>
            </div>

            {/* Filtro de pesquisa e Botão de Ordenação */}
            {products.length > 0 && (
              <div className="mb-6 flex flex-col md:flex-row items-center justify-between gap-4 p-4 bg-white bg-opacity-15 rounded-lg border border-white border-opacity-20 shadow-inner">
                <div className="w-full md:w-1/2">
                  <input
                    type="text"
                    placeholder="Pesquisar por SKU ou Nome do Produto..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full p-2 bg-gray-700 bg-opacity-50 text-white rounded-md border border-gray-600 focus:outline-none focus:ring-2 focus:ring-purple-500 transition-all duration-200"
                  />
                </div>
                <button
                  onClick={handleSortByProfit}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-5 rounded-full transition-all duration-300 ease-in-out transform hover:scale-105 shadow-lg flex-shrink-0"
                >
                  Ordenar por Menor Rentabilidade
                </button>
              </div>
            )}

            {/* Tabela de produtos */}
            {products.length > 0 && (
              <div className="overflow-x-auto w-full mb-8">
                <table className="min-w-full bg-white bg-opacity-15 rounded-lg shadow-inner">
                  <thead><tr className="bg-purple-700 bg-opacity-50 text-white">
                    <th className="px-4 py-3 text-left text-sm font-semibold">Vendedor SKU</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Produto</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Peso (kg)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Preço Oferta (R$)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Custo (R$)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Comissão (R$)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Frete (R$)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold">Preço Final (R$)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold rounded-tr-lg">Margem de Lucro (%)</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold rounded-tr-lg">Ações</th>
                  </tr></thead>
                  <tbody>
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan="12" className="px-4 py-3 text-center text-gray-200">Nenhum produto encontrado com o termo de pesquisa.</td>
                      </tr>
                    ) : (
                      filteredProducts.map((product, index) => (
                        <tr key={product.sku} className="border-t border-white border-opacity-20 hover:bg-white hover:bg-opacity-20 transition-all duration-200">
                          <td className="px-4 py-3 text-sm text-gray-100">{product.sellerSku}</td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.name}</td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.weight.toFixed(3)}</td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.originalPrice.toFixed(2)}</td>
                          <td className="px-4 py-3 text-sm">
                            <input
                              type="number"
                              value={product.cost}
                              onChange={(e) => handleCostChange(index, e.target.value)}
                              className="w-24 p-2 bg-gray-700 bg-opacity-50 text-white rounded-md border border-gray-600 focus:outline-none focus:ring-2 focus:ring-purple-500 transition-all duration-200"
                              placeholder="Custo"
                            />
                          </td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.marketplaceCommission.toFixed(2)}</td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.freightCost.toFixed(2)}</td>
                          <td className="px-4 py-3 text-sm text-gray-100">{product.finalPrice.toFixed(2)}</td>
                          <td className={`px-4 py-3 text-sm ${product.profit >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                            {product.profit.toFixed(2)}
                          </td>
                          <td className={`px-4 py-3 text-sm ${product.profitMargin >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                            {product.profitMargin.toFixed(2)}%
                          </td>
                          <td className="px-4 py-3 text-sm">
                            <button onClick={() => saveProductToFirestore(product)} disabled={!isAuthReady} className={`bg-green-600 hover:bg-green-700 text-white font-bold py-1 px-3 rounded-full text-xs transition-all duration-300 ${!isAuthReady ? 'opacity-50 cursor-not-allowed' : ''}`}>Salvar Anúncio</button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* Conteúdo da Aba Anúncios Salvos */}
        {activeTab === 'ads' && db && userId && ( // Renderiza apenas se Firebase estiver inicializado e autenticado
          <div className="w-full mt-8 p-8 bg-white bg-opacity-10 backdrop-filter backdrop-blur-lg rounded-xl shadow-2xl">
            <h2 className="text-3xl font-bold mb-6 text-center text-white drop-shadow-lg">
              ✨ Meus Anúncios Salvos
            </h2>
            {savedProducts.length === 0 ? (
              <p className="text-gray-200 text-center text-lg">Nenhum anúncio salvo ainda. Salve alguns produtos para vê-los aqui!</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {savedProducts.map((product) => (
                  <div key={product.id} className="bg-purple-800 bg-opacity-40 rounded-lg shadow-xl p-4 flex flex-col items-center text-center border border-white border-opacity-20 transform transition-all duration-300 hover:scale-105">
                    {product.imageUrl && (
                      <img 
                        src={product.imageUrl} 
                        alt={product.name} 
                        className="w-full h-32 object-contain rounded-md mb-3 border border-purple-400" 
                        onError={(e) => { e.target.onerror = null; e.target.src = "https://placehold.co/150x100/A78BFA/ffffff?text=Sem+Imagem"; }} // Fallback
                      />
                    )}
                    {!product.imageUrl && (
                      <div className="w-full h-32 flex items-center justify-center bg-purple-700 rounded-md mb-3 text-gray-300 text-sm">Sem Imagem</div>
                    )}
                    <h4 className="text-lg font-semibold text-white mb-2">{product.name}</h4>
                    <p className="text-sm text-gray-200">
                      **SKU:** {product.sku} <br />
                      **Vendedor SKU:** {product.sellerSku || 'N/A'} {/* Exibe Vendedor SKU no anúncio salvo */}
                    </p>
                    <p className="text-sm text-gray-200">
                      **Preço Oferta:** R$ {product.sellingPrice ? product.sellingPrice.toFixed(2) : '0.00'}
                    </p>
                    <p className="text-sm text-gray-200">
                      **Custo:** R$ {product.cost ? parseFloat(product.cost).toFixed(2) : '0.00'}
                    </p>
                    <p className="text-sm text-gray-200">
                      **Frete:** R$ {product.freightCost ? product.freightCost.toFixed(2) : '0.00'}
                    </p>
                    <p className="text-sm text-gray-200">
                      **Comissão:** R$ {product.marketplaceCommission ? product.marketplaceCommission.toFixed(2) : '0.00'}
                    </p>
                    <p className={`text-lg font-bold ${product.profit >= 0 ? 'text-green-300' : 'text-red-300'} mt-2`}>
                      Lucro: R$ {product.profit ? product.profit.toFixed(2) : '0.00'}
                    </p>
                    <p className={`text-md font-bold ${product.profitMargin >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                      Margem: {product.profitMargin ? product.profitMargin.toFixed(2) : '0.00'}%
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Modal de mensagem */}
        {showModal && (
          <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
            <div className="bg-white p-6 rounded-lg shadow-xl text-gray-800 max-w-sm text-center transform scale-100 transition-transform duration-300">
              <h3 className="text-xl font-semibold mb-4">Aviso!</h3>
              <p className="mb-6">{modalMessage}</p>
              <button
                onClick={closeModal}
                className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-4 rounded-md transition-all duration-300"
              >
                Entendi
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default App;
